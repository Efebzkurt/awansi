// Package wsconn holds one venue websocket open across disconnects and reports
// honestly about what it missed.
//
// Ported from the Python research code's stream client, whose framing is the
// valuable part rather than its message parsing:
//
//   - Reconnecting is routine, not exceptional. Venues close connections on a
//     schedule, so a client that treats a disconnect as fatal stops working
//     for no reason.
//   - A silent socket looks exactly like a quiet market. Every consumer must be
//     able to ask how old the data is, which is why AgeMS is not an extra.
//   - Whatever traded while the socket was down is never redelivered. Gap says
//     so, and the caller repairs from REST. A feed that quietly resumes is worse
//     than one that admits the hole.
//
// The decoding of frames is deliberately not here. Adapters expose a pure
// Decode(raw, nowMS) that this package feeds, which is what lets three venues'
// message formats be tested from captured bytes with no socket involved.
package wsconn

import (
	"context"
	"errors"
	"log/slog"
	"math/rand"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/backoff"
)

type State string

const (
	StateConnecting State = "connecting"
	StateOpen       State = "open"
	StateClosed     State = "closed"
)

// stableAfter is how long a connection must last before its success resets the
// backoff. Without it, a socket that is accepted and dropped immediately looks
// like a success every time and retries forever at the starting delay.
const stableAfter = 30 * time.Second

type Config struct {
	// Name identifies this connection in logs: "hyperliquid/BTC".
	Name string
	URL  string

	// OnConnect runs after every successful dial, including reconnects, and is
	// where subscriptions are sent. It must be idempotent, it will run again
	// on every reconnect, which is the point: a resubscribe is how the venue is
	// told what we still want.
	OnConnect func(ctx context.Context, c *Conn) error

	// OnMessage receives every non-control frame.
	//
	// The slice is not retained by this package, but callers must copy it before
	// handing it to another goroutine or storing it, treat it as valid only
	// for the duration of the call.
	OnMessage func(raw []byte, atMS int64)

	// Keepalive, if set, runs every KeepaliveInterval while connected. Each venue
	// spells its own, so it is a hook rather than a setting.
	Keepalive         func(ctx context.Context, c *Conn) error
	KeepaliveInterval time.Duration

	OnState func(State)

	Backoff   backoff.Schedule
	ReadLimit int64
	Log       *slog.Logger

	// Dial opens each session's link. Nil is a websocket of its own, which is
	// what every venue but Hyperliquid wants. See Link.
	Dial Dialer
}

type Conn struct {
	cfg Config
	log *slog.Logger

	mu        sync.RWMutex
	link      Link
	state     State
	lastMsgMS int64
	connects  int
	gap       bool
}

func New(cfg Config) *Conn {
	if cfg.Log == nil {
		cfg.Log = slog.Default()
	}
	if cfg.Dial == nil {
		cfg.Dial = DialWebsocket
	}
	if cfg.ReadLimit <= 0 {
		cfg.ReadLimit = 8 << 20
	}
	if cfg.Backoff.Jitter == 0 {
		cfg.Backoff.Jitter = 0.25
	}
	if cfg.Backoff.Rand == nil {
		cfg.Backoff.Rand = rand.Float64
	}
	return &Conn{
		cfg:   cfg,
		log:   cfg.Log.With("conn", cfg.Name),
		state: StateClosed,
		// Nothing received yet, so assume a hole rather than claim continuity
		// we have not earned.
		gap: true,
	}
}

// Run dials and redials until ctx is cancelled. It blocks.
func (c *Conn) Run(ctx context.Context) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		openedAt := time.Now()
		err := c.session(ctx)

		if ctx.Err() != nil {
			c.setState(StateClosed)
			return ctx.Err()
		}

		c.setState(StateClosed)
		// Whatever happened while we were away was not delivered and cannot be
		// recovered from the socket. Say so; the caller repairs via REST.
		c.markGap()

		if time.Since(openedAt) >= stableAfter {
			c.cfg.Backoff.Reset()
		}
		delay := c.cfg.Backoff.Next()
		c.log.Warn("feed disconnected, retrying", "in", delay.Round(time.Millisecond), "err", err)

		t := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			t.Stop()
			return ctx.Err()
		case <-t.C:
		}
	}
}

// session runs one connection to completion and returns why it ended.
func (c *Conn) session(ctx context.Context) error {
	c.setState(StateConnecting)

	dialCtx, cancelDial := context.WithTimeout(ctx, 20*time.Second)
	link, err := c.cfg.Dial(dialCtx, c.cfg.URL, c.cfg.ReadLimit)
	cancelDial()
	if err != nil {
		return err
	}

	sessCtx, cancelSess := context.WithCancel(ctx)
	defer cancelSess()
	defer func() {
		c.mu.Lock()
		c.link = nil
		c.mu.Unlock()
		link.Close()
	}()

	c.mu.Lock()
	c.link = link
	c.connects++
	c.lastMsgMS = time.Now().UnixMilli()
	c.mu.Unlock()
	c.setState(StateOpen)
	c.log.Info("feed open", "url", c.cfg.URL)

	if c.cfg.OnConnect != nil {
		if err := c.cfg.OnConnect(sessCtx, c); err != nil {
			return err
		}
	}

	if c.cfg.Keepalive != nil && c.cfg.KeepaliveInterval > 0 {
		go c.keepalive(sessCtx)
	}

	for {
		raw, err := link.Read(sessCtx)
		if err != nil {
			return err
		}
		now := time.Now().UnixMilli()
		c.mu.Lock()
		c.lastMsgMS = now
		c.mu.Unlock()

		if c.cfg.OnMessage != nil {
			c.cfg.OnMessage(raw, now)
		}
	}
}

func (c *Conn) keepalive(ctx context.Context) {
	t := time.NewTicker(c.cfg.KeepaliveInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := c.cfg.Keepalive(ctx, c); err != nil && ctx.Err() == nil {
				c.log.Warn("keepalive failed", "err", err)
			}
		}
	}
}

// Send writes one text frame. Safe to call from any goroutine.
func (c *Conn) Send(ctx context.Context, payload []byte) error {
	c.mu.RLock()
	link := c.link
	open := c.state == StateOpen
	c.mu.RUnlock()
	if link == nil || !open {
		return errors.New("wsconn: not connected")
	}
	return link.Write(ctx, payload)
}

func (c *Conn) setState(s State) {
	c.mu.Lock()
	changed := c.state != s
	c.state = s
	c.mu.Unlock()
	if changed && c.cfg.OnState != nil {
		c.cfg.OnState(s)
	}
}

func (c *Conn) State() State {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.state
}

func (c *Conn) Connected() bool { return c.State() == StateOpen }

// Gap reports whether the stream has a hole the socket cannot fill.
func (c *Conn) Gap() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.gap
}

func (c *Conn) markGap() {
	c.mu.Lock()
	c.gap = true
	c.mu.Unlock()
}

// ClearGap is called once the caller has repaired the series from REST.
func (c *Conn) ClearGap() {
	c.mu.Lock()
	c.gap = false
	c.mu.Unlock()
}

// AgeMS is milliseconds since the last frame. Large is the danger sign, and it
// is the only way to tell a silent socket from a quiet market.
func (c *Conn) AgeMS(nowMS int64) int64 {
	c.mu.RLock()
	last := c.lastMsgMS
	c.mu.RUnlock()
	if last == 0 {
		return 1 << 62
	}
	if d := nowMS - last; d > 0 {
		return d
	}
	return 0
}

func (c *Conn) IsStale(maxAgeMS, nowMS int64) bool { return c.AgeMS(nowMS) > maxAgeMS }

type Snapshot struct {
	Name      string `json:"name"`
	State     State  `json:"state"`
	Connects  int    `json:"connects"`
	Gap       bool   `json:"gap"`
	AgeMS     int64  `json:"age_ms"`
	LastMsgMS int64  `json:"last_msg_ms"`
}

// Snapshot is everything a status display needs, read under one lock.
func (c *Conn) Snapshot(nowMS int64) Snapshot {
	c.mu.RLock()
	defer c.mu.RUnlock()
	age := int64(1 << 62)
	if c.lastMsgMS != 0 {
		if d := nowMS - c.lastMsgMS; d > 0 {
			age = d
		} else {
			age = 0
		}
	}
	return Snapshot{
		Name: c.cfg.Name, State: c.state, Connects: c.connects,
		Gap: c.gap, AgeMS: age, LastMsgMS: c.lastMsgMS,
	}
}

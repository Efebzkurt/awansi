package hyperliquid

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// Mux carries every public Hyperliquid stream this process holds on one
// websocket.
//
// The reason is the venue's limits, per IP: ten connections at once, thirty new
// ones a minute, a thousand subscriptions. A socket per chart, which is how the
// other venues are read, is out of connections by the eleventh pane and out of
// new ones by a quick scroll through the watchlist. So each feed, the board and
// the mark feed are handed a link onto this connection instead, see
// wsconn.Link, and everything wsconn promises about reconnects, gaps and age
// holds over the link the same way it does over a socket.
//
// Subscriptions are counted. Two charts on BTC are one trades subscription,
// sent when the first asks and withdrawn when the last lets go. Frames are
// routed back by channel and coin to every link holding that route.
//
// When the connection drops, every link fails at once. Each Conn marks its gap,
// dials again, which waits for the connection to come back, and resubscribes,
// which is the same recovery a socket of its own would have had.
type Mux struct {
	url string
	log *slog.Logger
	// maxSubs is where this process stops subscribing, under the venue's
	// thousand so the account streams and a reconnect's overlap have room.
	maxSubs int

	once sync.Once
	conn *wsconn.Conn

	// sendMu orders the frames that change a subscription with the decisions
	// that call for them. Held across the decision and the send, so a link
	// letting go of a stream's last hold and another taking its first reach
	// the venue in the order they happened. Taken before mu, never after, and
	// never by route, so a slow write cannot hold up the frames being read.
	sendMu sync.Mutex

	mu    sync.Mutex
	open  bool
	ready chan struct{} // closed while open, replaced on each close
	links map[*link]struct{}
	// subs is every subscription on the connection, by its canonical frame,
	// with how many links hold it.
	subs map[string]int
	// routes is which links want frames on each route, and how many of their
	// subscriptions lead there.
	routes map[string]map[*link]int
}

// linkBuffer is how many frames a link may fall behind by before it is cut
// off. A consumer that slow is better resubscribed, with a fresh book, than
// fed a backlog of stale ones, and the connection must never wait for it.
const linkBuffer = 4096

// maxSubscriptions is this process's ceiling, against the venue's 1000 an IP.
const maxSubscriptions = 900

// ErrFull is a subscription refused because the IP's allowance is spent.
var ErrFull = errors.New("hyperliquid: this server is subscribed to as many streams as the venue allows")

// errDropped ends every link when the shared connection goes.
var errDropped = errors.New("hyperliquid: the shared connection dropped")

// errBehind ends a link that stopped reading.
var errBehind = errors.New("hyperliquid: stream consumer fell behind")

func NewMux(url string, log *slog.Logger) *Mux {
	if log == nil {
		log = slog.Default()
	}
	return &Mux{
		url: url, log: log.With("venue", "hyperliquid"), maxSubs: maxSubscriptions,
		ready:  make(chan struct{}),
		links:  map[*link]struct{}{},
		subs:   map[string]int{},
		routes: map[string]map[*link]int{},
	}
}

// start opens the shared connection, once, for the life of the process.
func (m *Mux) start() {
	m.once.Do(func() {
		m.conn = wsconn.New(wsconn.Config{
			Name: "hyperliquid/shared", URL: m.url, Log: m.log,
			OnConnect: func(context.Context, *wsconn.Conn) error {
				m.mu.Lock()
				m.open = true
				close(m.ready)
				m.mu.Unlock()
				return nil
			},
			OnMessage: m.route,
			OnState: func(s wsconn.State) {
				if s == wsconn.StateClosed {
					m.dropped()
				}
			},
			Keepalive: func(ctx context.Context, c *wsconn.Conn) error {
				return c.Send(ctx, pingFrame)
			},
			KeepaliveInterval: keepaliveEvery,
		})
		go func() { _ = m.conn.Run(context.Background()) }()
	})
}

// dropped fails every link and forgets every subscription. The links redial
// and resubscribe, so what the next connection carries is exactly what is
// still wanted.
func (m *Mux) dropped() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.open {
		m.open = false
		m.ready = make(chan struct{})
	}
	for l := range m.links {
		l.fail(errDropped)
	}
	m.links = map[*link]struct{}{}
	m.subs = map[string]int{}
	m.routes = map[string]map[*link]int{}
}

// Dial is a wsconn.Dialer: a link onto the shared connection, once it is open.
func (m *Mux) Dial(ctx context.Context, _ string, _ int64) (wsconn.Link, error) {
	m.start()
	for {
		m.mu.Lock()
		if m.open {
			l := &link{mux: m, in: make(chan []byte, linkBuffer), done: make(chan struct{}),
				held: map[string]string{}}
			m.links[l] = struct{}{}
			m.mu.Unlock()
			return l, nil
		}
		ready := m.ready
		m.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-ready:
		}
	}
}

// Stats is how many links and subscriptions the connection carries.
func (m *Mux) Stats() (links, subs int, open bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.links), len(m.subs), m.open
}

// route hands one frame to every link that wants it.
func (m *Mux) route(raw []byte, _ int64) {
	key, ok := frameRoute(raw)
	if !ok {
		return
	}
	if key == "" {
		// Answers that belong to no stream: pongs, and errors, which are
		// said here because no single link can be told.
		var f frame
		if json.Unmarshal(raw, &f) == nil && f.Channel == "error" {
			m.log.Warn("hyperliquid refused a request on the shared connection", "said", string(f.Data))
		}
		return
	}
	var gone []string
	m.mu.Lock()
	for l := range m.routes[key] {
		select {
		case l.in <- append([]byte(nil), raw...):
		default:
			// Never wait for one slow reader: every other stream on the
			// connection would wait with it.
			gone = append(gone, m.release(l)...)
			l.fail(errBehind)
		}
	}
	m.mu.Unlock()
	if len(gone) > 0 {
		// Off the read path: this goroutine is the one reading the socket.
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			m.withdraw(ctx, gone)
		}()
	}
}

// subscribe adds one of a link's subscriptions, sending it if it is new.
func (m *Mux) subscribe(ctx context.Context, l *link, sub map[string]any) error {
	key, err := canonical(sub)
	if err != nil {
		return err
	}
	rk, err := subRoute(sub)
	if err != nil {
		return err
	}

	m.sendMu.Lock()
	defer m.sendMu.Unlock()
	m.mu.Lock()
	if _, ok := m.links[l]; !ok || !m.open {
		m.mu.Unlock()
		return errDropped
	}
	if _, held := l.held[key]; held {
		m.mu.Unlock()
		return nil
	}
	first := m.subs[key] == 0
	if first && len(m.subs) >= m.maxSubs {
		m.mu.Unlock()
		return ErrFull
	}
	m.subs[key]++
	l.held[key] = rk
	if m.routes[rk] == nil {
		m.routes[rk] = map[*link]int{}
	}
	m.routes[rk][l]++
	m.mu.Unlock()

	if !first {
		// Already on the wire for somebody else. The venue will not send
		// this link a snapshot of its own, but nothing here needs one: the
		// book restates itself every frame and the rest are streams.
		return nil
	}
	frame, err := json.Marshal(map[string]any{"method": "subscribe", "subscription": sub})
	if err != nil {
		return err
	}
	return m.conn.Send(ctx, frame)
}

// unsubscribe withdraws one of a link's subscriptions, and from the wire when
// nobody else holds it.
func (m *Mux) unsubscribe(ctx context.Context, l *link, sub map[string]any) error {
	key, err := canonical(sub)
	if err != nil {
		return err
	}
	m.sendMu.Lock()
	defer m.sendMu.Unlock()
	m.mu.Lock()
	last := m.drop(l, key)
	open := m.open
	m.mu.Unlock()
	if !last || !open {
		return nil
	}
	return m.sendUnsubscribe(ctx, key)
}

// drop removes one held subscription from a link. Reports whether that was
// the last holder. Called with mu held.
func (m *Mux) drop(l *link, key string) bool {
	rk, held := l.held[key]
	if !held {
		return false
	}
	delete(l.held, key)
	if r := m.routes[rk]; r != nil {
		if r[l]--; r[l] <= 0 {
			delete(r, l)
		}
		if len(r) == 0 {
			delete(m.routes, rk)
		}
	}
	m.subs[key]--
	if m.subs[key] <= 0 {
		delete(m.subs, key)
		return true
	}
	return false
}

// release withdraws everything a link holds and forgets it. Called with mu
// held; the unsubscribe frames go out after, without it.
func (m *Mux) release(l *link) []string {
	var gone []string
	for key := range l.held {
		if m.drop(l, key) {
			gone = append(gone, key)
		}
	}
	delete(m.links, l)
	return gone
}

func (m *Mux) sendUnsubscribe(ctx context.Context, key string) error {
	frame := []byte(`{"method":"unsubscribe","subscription":` + key + `}`)
	return m.conn.Send(ctx, frame)
}

// withdraw unsubscribes the streams a released link was the last to hold,
// after the lock it was released under. Each is asked about again first: a
// link may have taken one up in between, and its subscribe is already on the
// wire.
func (m *Mux) withdraw(ctx context.Context, keys []string) {
	m.sendMu.Lock()
	defer m.sendMu.Unlock()
	for _, key := range keys {
		m.mu.Lock()
		held, open := m.subs[key] > 0, m.open
		m.mu.Unlock()
		if held || !open {
			continue
		}
		if err := m.sendUnsubscribe(ctx, key); err != nil {
			m.log.Debug("unsubscribing a released stream", "sub", key, "err", err)
		}
	}
}

// link is one Conn's view of the shared connection.
type link struct {
	mux  *Mux
	in   chan []byte
	done chan struct{}
	once sync.Once
	err  error
	// held is this link's subscriptions, canonical frame to route.
	held map[string]string
}

func (l *link) fail(err error) {
	l.once.Do(func() {
		l.err = err
		close(l.done)
	})
}

func (l *link) Read(ctx context.Context) ([]byte, error) {
	select {
	case raw := <-l.in:
		return raw, nil
	case <-l.done:
		return nil, l.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// Write takes what a Conn would have sent down a socket of its own: a
// subscription, an unsubscription, or a ping. Pings are the shared
// connection's business and go no further.
func (l *link) Write(ctx context.Context, payload []byte) error {
	var msg struct {
		Method       string         `json:"method"`
		Subscription map[string]any `json:"subscription"`
	}
	if err := json.Unmarshal(payload, &msg); err != nil {
		return fmt.Errorf("hyperliquid: not a frame the shared connection can carry: %w", err)
	}
	switch msg.Method {
	case "ping":
		return nil
	case "subscribe":
		return l.mux.subscribe(ctx, l, msg.Subscription)
	case "unsubscribe":
		return l.mux.unsubscribe(ctx, l, msg.Subscription)
	}
	return fmt.Errorf("hyperliquid: the shared connection carries subscriptions, not %q", msg.Method)
}

// Close lets go of everything the link held.
func (l *link) Close() {
	m := l.mux
	m.mu.Lock()
	gone := m.release(l)
	m.mu.Unlock()
	l.fail(errors.New("hyperliquid: link closed"))
	if len(gone) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	m.withdraw(ctx, gone)
}

// canonical is a subscription's identity: its JSON with the keys in order,
// which encoding/json guarantees for a map.
func canonical(sub map[string]any) (string, error) {
	if len(sub) == 0 {
		return "", errors.New("hyperliquid: an empty subscription")
	}
	b, err := json.Marshal(sub)
	return string(b), err
}

// subRoute is where a subscription's frames will be found: its type and coin,
// and the interval for candles. The fast and full books share a route because
// their frames are the same channel and the same coin.
func subRoute(sub map[string]any) (string, error) {
	typ, _ := sub["type"].(string)
	if typ == "" {
		return "", errors.New("hyperliquid: a subscription with no type")
	}
	coin, _ := sub["coin"].(string)
	switch typ {
	case "candle":
		iv, _ := sub["interval"].(string)
		return typ + "|" + coin + "|" + iv, nil
	case "allMids":
		return typ + "|", nil
	case "trades", "l2Book", "bbo", "activeAssetCtx":
		if coin == "" {
			return "", fmt.Errorf("hyperliquid: a %s subscription with no coin", typ)
		}
		return typ + "|" + coin, nil
	}
	return "", fmt.Errorf("hyperliquid: the shared connection does not route %q", typ)
}

// frameRoute is the route a frame belongs on, "" for one that belongs to no
// stream, and false for one that cannot be read.
func frameRoute(raw []byte) (string, bool) {
	var f frame
	if err := json.Unmarshal(raw, &f); err != nil {
		return "", false
	}
	var coin struct {
		Coin string `json:"coin"`
		S    string `json:"s"`
		I    string `json:"i"`
	}
	switch f.Channel {
	case "trades":
		var rows []struct {
			Coin string `json:"coin"`
		}
		if json.Unmarshal(f.Data, &rows) != nil || len(rows) == 0 {
			return "", false
		}
		return "trades|" + rows[0].Coin, true
	case "l2Book", "bbo", "activeAssetCtx":
		if json.Unmarshal(f.Data, &coin) != nil || coin.Coin == "" {
			return "", false
		}
		return f.Channel + "|" + coin.Coin, true
	case "candle":
		if json.Unmarshal(f.Data, &coin) != nil || coin.S == "" {
			return "", false
		}
		return "candle|" + coin.S + "|" + coin.I, true
	case "allMids":
		return "allMids|", true
	case "subscriptionResponse":
		// Handed to the links that asked, which read it as an ack.
		var ack struct {
			Subscription map[string]any `json:"subscription"`
		}
		if json.Unmarshal(f.Data, &ack) != nil {
			return "", false
		}
		rk, err := subRoute(ack.Subscription)
		if err != nil {
			return "", false
		}
		return rk, true
	}
	return "", true
}

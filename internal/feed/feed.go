// Package feed owns one venue connection per symbol and keeps everything
// derived from it, candles, book, top of book, in step.
//
// One socket serves every timeframe. The trade stream is the same trades
// whatever candle size you are looking at, so a Feed folds each trade into
// every aggregator it holds rather than opening a connection per interval.
package feed

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/efebzkurt/awansi/internal/book"
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// staleAfterMS is when a quiet socket stops being a quiet market.
const staleAfterMS = 15_000

// Update is what a Feed publishes when something changed.
type Update struct {
	Venue    domain.Venue    `json:"venue"`
	Symbol   domain.Symbol   `json:"symbol"`
	Kind     string          `json:"kind"`
	Interval domain.Interval `json:"interval,omitempty"`
	Bar      *candles.Bar    `json:"bar,omitempty"`
	// Bars is closed history, sent only on a snapshot and only for a range
	// interval. A timed chart fetches its history from /api/candles, which
	// goes to the venue; range bars exist nowhere but in the aggregator that
	// folded them, so the snapshot is the only place they can come from.
	Bars []candles.Bar `json:"bars,omitempty"`
	// Lead is the session so far before the first of Bars; see
	// candles.SessionSums.
	Lead    *candles.SessionSums `json:"lead,omitempty"`
	Final   bool                 `json:"final,omitempty"`
	Quote   *domain.Quote        `json:"quote,omitempty"`
	Funding *domain.Funding      `json:"funding,omitempty"`
	Bids    []domain.Level       `json:"bids,omitempty"`
	Asks    []domain.Level       `json:"asks,omitempty"`
	Status  *Status              `json:"status,omitempty"`
}

type Status struct {
	Connected bool   `json:"connected"`
	Stale     bool   `json:"stale"`
	Gap       bool   `json:"gap"`
	AgeMS     int64  `json:"age_ms"`
	BookReady bool   `json:"book_ready"`
	Resyncs   int    `json:"resyncs"`
	ServerMS  int64  `json:"server_ms"`
	Note      string `json:"note,omitempty"`
}

type Config struct {
	// Market is the venue adapter. Everything this feed knows about an
	// exchange, its REST client, its stream URLs, its frame decoder and its
	// book sequencing rule, arrives through it.
	Market    exchange.Market
	Symbol    domain.Symbol
	Intervals []domain.Interval
	BookDepth int
	Log       *slog.Logger
}

type Feed struct {
	cfg   Config
	log   *slog.Logger
	conns []*wsconn.Conn

	mu    sync.RWMutex
	aggs  map[domain.Interval]candles.Folder
	quote domain.Quote
	// The last funding frame this market sent. A level rather than an event:
	// what a perpetual costs to hold is true until the venue changes it, so a
	// subscriber joining between frames is told the current one.
	funding domain.Funding
	// When a mark was last published on its own, by the frame's clock. See
	// markEveryMS in dispatch.go.
	markSentMS int64

	// How far this machine's clock runs ahead of the venue's, in milliseconds,
	// and when the window holding that measurement opened. See noteClock.
	skewMS   int64
	skewAtMS int64
	haveSkew bool

	// The last closed bar published per interval, so the repair in reseedAll
	// only says something when it has something new to say.
	repaired map[domain.Interval]candles.Bar

	// The latest frame of the venue's own candle per interval, on a venue that
	// streams them. When the next candle opens this is the previous one's final
	// state. See foldCandle.
	streamed map[domain.Interval]candles.Bar

	// A socket back from a drop asks for a reseed here, see noteState, and
	// dropped is whether one has dropped since the last time it was open.
	reseedSoon chan struct{}
	dropped    atomic.Bool

	// When a socket of this feed last opened, by this machine's clock, zero
	// until one has. A print stamped before it is the venue replaying history
	// on subscribe, not a trade. See replayed.
	openedMS atomic.Int64

	// How far either side of the touch the book is published, in price. Zero
	// until the instrument is known, which falls back to a plain count.
	bookReach float64

	// The instrument's own tick, and how many holders each range interval has.
	//
	// A range interval names a count of ticks, "100r", so turning it into
	// the price a bar has to cover needs this. It is resolved from the venue's
	// instrument list alongside bookReach, and a feed that could not get it
	// cannot fold range bars at all; see HoldRange.
	tickSize  float64
	rangeRefs map[domain.Interval]int

	// The live prints of the last few minutes, oldest first. A range span's
	// history is fetched from REST and the socket keeps printing meanwhile;
	// these are what joins the two, folded into a new aggregator in the same
	// lock that installs it, so the chart runs from its history into the
	// socket with nothing dropped. Kept all the time rather than only during a
	// build, because a build can wait on the venue's request budget. See
	// RangeAggregator.Continue.
	recent []domain.Trade

	// When the book may next be fetched from REST. See resyncBook: a snapshot
	// is retried four times a second, which is right when one request failed
	// and wrong when the venue has said to stop.
	bookAfter time.Time

	bk *book.Maintainer

	subMu sync.RWMutex
	subs  map[chan Update]struct{}
}

func New(cfg Config) *Feed {
	if cfg.Log == nil {
		cfg.Log = slog.Default()
	}
	if cfg.BookDepth <= 0 {
		// The ceiling, not the selection. How far out the book goes is a price,
		// see bookReachTicks, and this only stops a coarse grouping from
		// walking a book that has been accumulating levels for hours.
		cfg.BookDepth = 5000
	}
	if len(cfg.Intervals) == 0 {
		cfg.Intervals = []domain.Interval{
			domain.I1m, domain.I5m, domain.I15m, domain.I1h, domain.I4h, domain.I1d,
		}
	}

	f := &Feed{
		cfg:  cfg,
		log:  cfg.Log.With("venue", cfg.Market.Venue(), "symbol", cfg.Symbol),
		aggs: make(map[domain.Interval]candles.Folder, len(cfg.Intervals)),
		bk:   book.NewMaintainer(cfg.Symbol, cfg.Market.Sequencer()),
		subs: make(map[chan Update]struct{}),

		repaired:   make(map[domain.Interval]candles.Bar, len(cfg.Intervals)),
		streamed:   make(map[domain.Interval]candles.Bar, len(cfg.Intervals)),
		rangeRefs:  make(map[domain.Interval]int),
		reseedSoon: make(chan struct{}, 1),
	}
	for _, iv := range cfg.Intervals {
		if a, err := candles.New(iv); err == nil {
			f.aggs[iv] = a
		}
	}
	return f
}

// Subscribe returns a channel of updates and a function to stop it.
//
// The channel is buffered and dropped-on-full rather than blocking. A browser
// tab that stops reading must not be able to stall the socket goroutine for
// every other tab.
func (f *Feed) Subscribe(buffer int) (<-chan Update, func()) {
	if buffer <= 0 {
		buffer = 256
	}
	ch := make(chan Update, buffer)
	f.subMu.Lock()
	f.subs[ch] = struct{}{}
	f.subMu.Unlock()

	var once sync.Once
	return ch, func() {
		once.Do(func() {
			f.subMu.Lock()
			delete(f.subs, ch)
			f.subMu.Unlock()
			close(ch)
		})
	}
}

func (f *Feed) publish(u Update) {

	u.Venue, u.Symbol = f.cfg.Market.Venue(), f.cfg.Symbol
	f.subMu.RLock()
	defer f.subMu.RUnlock()
	for ch := range f.subs {
		select {
		case ch <- u:
		default: // slow consumer; it catches up on the next snapshot
		}
	}
}

// Run holds this market's sockets open until ctx is cancelled.
//
// A slice of connections rather than one, so a venue that needs two is not a
// special case here; the adapter simply returns two specs.
func (f *Feed) Run(ctx context.Context) error {
	specs, err := f.setup(ctx)
	if err != nil {
		return err
	}

	conns := make([]*wsconn.Conn, 0, len(specs))
	for _, spec := range specs {
		s := spec
		cfg := wsconn.Config{
			Name:      s.Name,
			URL:       s.URL,
			Dial:      s.Dial,
			Log:       f.cfg.Log,
			OnMessage: f.onMessage,
			OnState: func(st wsconn.State) {
				// A socket that dropped cuts every range bar left open, so no
				// candle ends up holding the prints from either side of the
				// hole. Timed bars need nothing here: they close on the clock
				// regardless, and the reseed repairs their volume.
				if st == wsconn.StateClosed {
					f.cutRangeBars()
				}
				f.noteState(st)
				f.publish(Update{Kind: "status", Status: f.status()})
			},
		}
		if len(s.Subscribe) > 0 {
			// Resent on every reconnect. That is the point of it being a hook:
			// a resubscribe is how the venue is told what we still want after
			// it dropped us.
			cfg.OnConnect = func(ctx context.Context, c *wsconn.Conn) error {
				for _, frame := range s.Subscribe {
					if err := c.Send(ctx, frame); err != nil {
						return err
					}
				}
				return nil
			}
		}
		if len(s.Keepalive) > 0 && s.KeepaliveInterval > 0 {
			cfg.Keepalive = func(ctx context.Context, c *wsconn.Conn) error {
				return c.Send(ctx, s.Keepalive)
			}
			cfg.KeepaliveInterval = s.KeepaliveInterval
		}
		conns = append(conns, wsconn.New(cfg))
	}

	f.mu.Lock()
	f.conns = conns
	f.mu.Unlock()

	go f.housekeeping(ctx)

	// Each socket runs until the context ends. The first failure returns, and
	// cancelling brings the rest down with it: a feed holding one of two
	// connections is a feed drawing half a chart.
	errs := make(chan error, len(conns))
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	for _, c := range conns {
		go func(c *wsconn.Conn) { errs <- c.Run(runCtx) }(c)
	}
	return <-errs
}

// How long a feed that could not start waits before trying again, doubling
// from the first to the most. Variables so a test need not wait out a second.
var (
	setupRetryFirst = time.Second
	setupRetryMost  = 30 * time.Second
)

// setup is what Run does before any socket is opened: the instrument, and the
// streams to open for it. Tried again until it works or the feed is let go.
//
// It used to be tried once. On 2026-11-29 a sign-in redirect cancelled the
// request that happened to be reading the venue's builder listing, the
// listing came back without it, and the gold feed a tab had just asked for
// was told its market did not exist. Run returned, nothing ran it again, and
// the pool kept handing that dead feed to the tab for as long as the tab held
// it: a chart with candles from the REST history and no price and no book
// under them, with a reload no help, because a reload picks the same feed back
// up inside the idle grace. A listing that missed a market is usually a
// listing read badly, and the next read has it.
//
// Safe to repeat because nothing here has started anything yet: no socket, no
// housekeeping. A symbol the venue really does not list costs a cached lookup
// every half minute for as long as somebody keeps it open.
func (f *Feed) setup(ctx context.Context) ([]exchange.StreamSpec, error) {
	wait := setupRetryFirst
	for {
		f.resolveInstrument(ctx)
		specs, err := f.cfg.Market.Streams(ctx, f.cfg.Symbol)
		if err == nil && len(specs) == 0 {
			err = fmt.Errorf("feed: %s has no streams for %s", f.cfg.Market.Venue(), f.cfg.Symbol)
		}
		if err == nil {
			return specs, nil
		}
		if ctx.Err() != nil {
			return nil, err
		}
		f.cfg.Log.Warn("feed could not start, trying again",
			"venue", f.cfg.Market.Venue(), "symbol", f.cfg.Symbol, "in", wait, "err", err)
		select {
		case <-ctx.Done():
			return nil, err
		case <-time.After(wait):
		}
		wait = min(wait*2, setupRetryMost)
	}
}

// resolveInstrument learns the instrument's tick size, which two things need.
//
// The book's reach either side of the touch is a multiple of it, and a range
// interval's span is a multiple of it. Both were computed from the same lookup
// even when only the first had a name for it, so it does the lookup once and
// stores the tick.
//
// Best effort for the book: a venue that will not answer, or a symbol it does
// not list, leaves the reach at zero and DepthWithin falls back to a plain
// count, which is the behaviour this replaces. Not best effort for range bars,
// with no tick there is no span, and HoldRange refuses rather than guessing
// a bar height.
func (f *Feed) resolveInstrument(ctx context.Context) {
	ins, err := f.cfg.Market.Instruments(ctx)
	if err != nil {
		// A range pane that moved on before the answer came is not the venue
		// being unavailable, and saying so sends the reader after the wrong thing.
		if ctx.Err() != nil {
			return
		}
		f.log.Warn("instrument: unavailable, book reach falls back to a level count", "err", err)
		return
	}
	for _, in := range ins {
		if in.Symbol != f.cfg.Symbol || in.TickSize <= 0 {
			continue
		}
		f.mu.Lock()
		f.tickSize = in.TickSize
		f.bookReach = in.TickSize * bookReachTicks
		f.mu.Unlock()
		return
	}
	f.log.Warn("instrument: no tick size, book reach falls back to a level count")
}

// snapshotRangeBars is how much range history one snapshot carries. Comfortably
// more than the couple of hundred a pane draws on arrival, so a chart can be
// zoomed out a long way before it runs out of bars.
const snapshotRangeBars = 1500

// Snapshot is everything a newly connected tab needs to draw immediately.
func (f *Feed) Snapshot(iv domain.Interval) Update {
	f.mu.RLock()
	var bar *candles.Bar
	var bars []candles.Bar
	var lead *candles.SessionSums
	if a, ok := f.aggs[iv]; ok {
		if b := a.Forming(); b != nil {
			cp := *b
			bar = &cp
		}
		// Whatever this feed has already folded at this span, plus the history
		// it was seeded with. A second pane on the same span, or a tab reopened
		// inside the registry's idle grace, gets the chart the first one built.
		//
		// Capped rather than all of it. The aggregator keeps thousands so a
		// chart can be dragged back through them; a tab opening needs the
		// screenful it draws and a few more, and the whole store is a frame of
		// several hundred kilobytes sent every time a pane is opened, split or
		// switched.
		if r, ok := a.(*candles.RangeAggregator); ok {
			bars = r.History(snapshotRangeBars)
			lead = r.SessionBefore(snapshotRangeBars)
		}
	}
	q := f.quote
	fr := f.funding
	f.mu.RUnlock()

	bids, asks := f.depth()
	out := Update{
		Venue: f.cfg.Market.Venue(), Symbol: f.cfg.Symbol, Kind: "snapshot",
		Interval: iv, Bar: bar, Bars: bars, Lead: lead, Quote: &q, Bids: bids, Asks: asks,
		Status: f.status(),
	}
	// Funding, if this market has said anything about it yet. A tab that opens
	// between two frames would otherwise wait for the next one, which on a
	// quiet rate can be a minute or longer.
	if fr.Rate != 0 || fr.NextMS > 0 {
		out.Funding = &fr
	}
	return out
}

func (f *Feed) status() *Status {
	now := time.Now().UnixMilli()
	st := &Status{ServerMS: now}
	// Folded across every socket this feed holds, and folded pessimistically:
	// connected only when all of them are, gap when any of them has one, and
	// the age of the quietest. A feed with one of two connections down is not
	// a healthy feed, and reporting the better half would say it was.
	conns := f.connections()
	if len(conns) > 0 {
		st.Connected = true
		for _, c := range conns {
			if !c.Connected() {
				st.Connected = false
			}
			if c.Gap() {
				st.Gap = true
			}
			if age := c.AgeMS(now); age > st.AgeMS {
				st.AgeMS = age
			}
			if c.IsStale(staleAfterMS, now) {
				st.Stale = true
			}
		}
	}
	bs := f.bk.Stats()
	st.BookReady = bs.Ready
	st.Resyncs = bs.Resyncs
	if bs.Crossed {
		st.Note = "book crossed"
	}
	return st
}

// Mark is the latest mark this feed has received, with when it arrived. Zero
// until the venue has sent one.
func (f *Feed) Mark() domain.Funding {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.funding
}

// connections returns this feed's sockets under the lock.
func (f *Feed) connections() []*wsconn.Conn {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.conns
}

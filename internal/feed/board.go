package feed

import (
	"bytes"
	"context"
	"log/slog"
	"sync"
	"sync/atomic"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// Board is the last print on markets nobody is charting.
//
// This exists for the watchlist, which asks a question a Feed cannot answer
// cheaply: what are twenty other markets doing, right now. A Feed is one symbol
// and everything derived from it, a socket, a book, an aggregator per
// timeframe, and twenty of those to read one number off each would be twenty
// order books maintained for a column of prices.
//
// # Which stream
//
// One trades subscription per symbol on the list, on a single shared
// connection. It is the last traded price rather than a mid, the number a
// watchlist is asking for.
//
// # What it does not carry
//
// The 24h open, so the change and the percentage cannot be computed here. The
// caller holds the venue's own 24h summary from REST and subtracts. That figure
// moves as the window slides, which is slow, so a cache measured in seconds
// costs the reading nothing.
//
// # The mark board
//
// The same machinery asks a second question, built by NewMarkBoard: the mark on
// each open position whose market nobody is charting. A position's PnL is
// priced at the mark, a chart's feed is where the mark otherwise comes from,
// and the account stream only sends a position when the position changes, so
// one on any other market moved with the thirty second poll. So this holds a
// market only while some tab has a position on it.
type Board struct {
	market exchange.Market
	log    *slog.Logger
	conn   *wsconn.Conn

	// Where this board connects and how it asks for a market: the venue's
	// trades on the watchlist board, its marks on the mark board.
	streams func() (exchange.StreamSpec, error)
	control func(syms []domain.Symbol, on bool, id int64) ([]byte, error)

	mu   sync.RWMutex
	last map[domain.Symbol]Print
	// The last mark on each market, on the mark board only. The venue's own
	// record, rate and next funding time included, as the feed sends it.
	marks map[domain.Symbol]domain.Funding
	// How many tabs want each symbol, and what the socket is actually
	// subscribed to. Two maps rather than one, because they disagree for as
	// long as a reconcile is in flight or the socket is down.
	refs map[domain.Symbol]int
	subd map[domain.Symbol]struct{}
	// The recent prints on each market, oldest first, and the number the next
	// one is given. See tape.go.
	tape    map[domain.Symbol][]TapePrint
	tapeSeq int64

	nextID atomic.Int64
}

// Print is the last trade seen on one market.
type Print struct {
	Price float64 `json:"price"`
	AtMS  int64   `json:"at_ms"`
}

// maxStreams is how many subscriptions one board holds.
//
// Nothing here approaches it, a watchlist is
// twenty rows, but a tab is free to ask for more, and going over turns into
// an error frame and a subscription that silently is not there.
const maxStreams = 200

func NewBoard(market exchange.Market, log *slog.Logger) *Board {
	if log == nil {
		log = slog.Default()
	}
	return &Board{
		market:  market,
		log:     log.With("venue", market.Venue(), "conn", "board"),
		streams: market.BoardStreams,
		control: market.BoardSubscribe,
		last:    make(map[domain.Symbol]Print, 64),
		marks:   make(map[domain.Symbol]domain.Funding),
		refs:    make(map[domain.Symbol]int, 64),
		subd:    make(map[domain.Symbol]struct{}, 64),
		tape:    make(map[domain.Symbol][]TapePrint, 64),
	}
}

// NewMarkBoard is the board of marks, see the type's comment, or nil on a venue
// that does not serve the mark this way.
func NewMarkBoard(market exchange.Market, log *slog.Logger) *Board {
	src, ok := market.(exchange.MarkBoard)
	if !ok {
		return nil
	}
	if log == nil {
		log = slog.Default()
	}
	b := NewBoard(market, log)
	b.log = log.With("venue", market.Venue(), "conn", "marks")
	b.streams, b.control = src.MarkStreams, src.MarkSubscribe
	return b
}

func (b *Board) Run(ctx context.Context) error {
	// The venue's bare all-market endpoint, with nothing subscribed yet.
	// Everything this connection carries is decided at runtime by which
	// symbols are on somebody's list, so there is no stream to name up front.
	spec, err := b.streams()
	if err != nil {
		return err
	}
	cfg := wsconn.Config{
		Name:      spec.Name,
		URL:       spec.URL,
		Dial:      spec.Dial,
		Log:       b.log,
		OnConnect: b.onConnect,
		OnMessage: b.onMessage,
	}
	if len(spec.Keepalive) > 0 && spec.KeepaliveInterval > 0 {
		cfg.Keepalive = func(ctx context.Context, c *wsconn.Conn) error {
			return c.Send(ctx, spec.Keepalive)
		}
		cfg.KeepaliveInterval = spec.KeepaliveInterval
	}
	b.conn = wsconn.New(cfg)
	return b.conn.Run(ctx)
}

// onConnect resubscribes everything after every dial.
//
// The socket forgets on a reconnect and the venue has no memory of what this
// connection wanted, so the subscribed set is cleared and asked for again from
// what tabs currently hold. This runs on the first connect too, which is what
// picks up a watchlist registered before the socket was up.
func (b *Board) onConnect(ctx context.Context, c *wsconn.Conn) error {
	b.mu.Lock()
	b.subd = make(map[domain.Symbol]struct{}, len(b.refs))
	want := make([]domain.Symbol, 0, len(b.refs))
	for sym, n := range b.refs {
		if n > 0 {
			want = append(want, sym)
		}
	}
	b.mu.Unlock()

	if len(want) == 0 {
		return nil
	}
	return b.subscribe(ctx, c, want)
}

// Watch registers interest in a set of symbols and returns the release for it.
//
// Reference counted, the way the feed registry is: two tabs with BTCUSDT on
// their lists are one subscription, and it goes away when the second of them
// drops it rather than the first. The release is safe to call more than once.
func (b *Board) Watch(ctx context.Context, syms []domain.Symbol) func() {
	if len(syms) == 0 {
		return func() {}
	}
	held := make([]domain.Symbol, 0, len(syms))

	b.mu.Lock()
	for _, s := range syms {
		if s == "" {
			continue
		}
		b.refs[s]++
		held = append(held, s)
	}
	b.mu.Unlock()

	b.reconcile(ctx)

	var once sync.Once
	return func() {
		once.Do(func() {
			b.mu.Lock()
			for _, s := range held {
				if b.refs[s] > 1 {
					b.refs[s]--
				} else {
					delete(b.refs, s)
					// The price goes with the subscription. Keeping it would
					// mean a symbol added back to a list an hour later drawing
					// an hour-old price for the moment before its first print.
					delete(b.last, s)
					delete(b.marks, s)
					delete(b.tape, s)
				}
			}
			b.mu.Unlock()
			b.reconcile(ctx)
		})
	}
}

// reconcile makes the socket's subscriptions match what tabs are holding.
func (b *Board) reconcile(ctx context.Context) {
	c := b.conn
	if c == nil || !c.Connected() {
		// Nothing to do: onConnect asks for the whole set from scratch.
		return
	}

	b.mu.Lock()
	var add, drop []domain.Symbol
	for sym, n := range b.refs {
		if n <= 0 {
			continue
		}
		if _, have := b.subd[sym]; !have && len(b.subd)+len(add) < maxStreams {
			add = append(add, sym)
		}
	}
	for sym := range b.subd {
		if b.refs[sym] <= 0 {
			drop = append(drop, sym)
		}
	}
	b.mu.Unlock()

	if len(drop) > 0 {
		if err := b.send(ctx, c, false, drop); err == nil {
			b.mu.Lock()
			for _, s := range drop {
				delete(b.subd, s)
			}
			b.mu.Unlock()
		}
	}
	if len(add) > 0 {
		_ = b.subscribe(ctx, c, add)
	}
}

func (b *Board) subscribe(ctx context.Context, c *wsconn.Conn, syms []domain.Symbol) error {
	if err := b.send(ctx, c, true, syms); err != nil {
		return err
	}
	b.mu.Lock()
	for _, s := range syms {
		b.subd[s] = struct{}{}
	}
	b.mu.Unlock()
	return nil
}

func (b *Board) send(ctx context.Context, c *wsconn.Conn, on bool, syms []domain.Symbol) error {
	// The frame shape is the venue's. The adapter builds it, and a symbol a venue does not list is dropped there
	// rather than failing the whole batch.
	payload, err := b.control(syms, on, b.nextID.Add(1))
	if err != nil {
		return err
	}
	if len(payload) == 0 {
		return nil
	}
	// One message per line. Hyperliquid takes a single subscription per frame,
	// so its adapter joins several with newlines; a JSON frame from any other
	// venue has no newline in it and goes out whole, as before.
	for _, frame := range bytes.Split(payload, []byte("\n")) {
		if len(bytes.TrimSpace(frame)) == 0 {
			continue
		}
		if err := c.Send(ctx, frame); err != nil {
			b.log.Debug("board control failed", "subscribe", on, "n", len(syms), "err", err)
			return err
		}
	}
	return nil
}

func (b *Board) onMessage(raw []byte, atMS int64) {
	// The adapter owns the frame shape, envelope and all.
	ev, err := b.market.Decode(raw, atMS)
	if err == nil && ev.Kind == domain.EventFunding {
		b.noteMark(ev.Funding, atMS)
		return
	}
	if err != nil || ev.Kind != domain.EventTrade {
		// Subscription acknowledgements and pongs land here too. There is
		// nothing to do about one either way.
		return
	}
	// Every print goes on the tape, for the trades widget.
	b.noteTape(ev.Trades, atMS)

	// The price wants a current one, not a sequence of them, so the last
	// print in the frame is the whole of what it needs.
	tr := ev.LastTrade()
	if tr == nil {
		return
	}
	if tr.Symbol == "" || tr.Price <= 0 {
		return
	}
	stamp := tr.AtMS
	if stamp == 0 {
		stamp = atMS
	}

	b.mu.Lock()
	// Out-of-order frames are possible on a reconnect, and the last price
	// should be the latest one rather than the last one to arrive.
	if prev, seen := b.last[tr.Symbol]; !seen || stamp >= prev.AtMS {
		b.last[tr.Symbol] = Print{Price: tr.Price, AtMS: stamp}
	}
	b.mu.Unlock()
}

// noteMark keeps the newest mark on a market some tab still holds.
//
// A frame for a market nobody holds is one that was on its way when the last
// tab let go, and keeping it would hand a stale mark to the next tab to ask.
func (b *Board) noteMark(f *domain.Funding, atMS int64) {
	if f == nil || f.Symbol == "" || f.Mark <= 0 {
		return
	}
	m := *f
	if m.AtMS == 0 {
		m.AtMS = atMS
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.refs[m.Symbol] <= 0 {
		return
	}
	if prev, seen := b.marks[m.Symbol]; !seen || m.AtMS >= prev.AtMS {
		b.marks[m.Symbol] = m
	}
}

// Marks is the last mark on each of the symbols asked for, in their order,
// skipping any that has not had one yet.
func (b *Board) Marks(syms []domain.Symbol) []domain.Funding {
	b.mu.RLock()
	defer b.mu.RUnlock()
	out := make([]domain.Funding, 0, len(syms))
	for _, s := range syms {
		if m, ok := b.marks[s]; ok {
			out = append(out, m)
		}
	}
	return out
}

// parseFloat reads one of the venue's string-encoded numbers.
//
// Last fills in the symbols asked for, skipping any that have not printed.
//
// A map rather than a slice in the caller's order, so a symbol the board has
// never seen comes back absent rather than as a zero the caller has to
// recognise as meaning "no answer".
func (b *Board) Last(syms []domain.Symbol) map[domain.Symbol]float64 {
	out := make(map[domain.Symbol]float64, len(syms))
	b.mu.RLock()
	defer b.mu.RUnlock()
	for _, s := range syms {
		if p, ok := b.last[s]; ok && p.Price > 0 {
			out[s] = p.Price
		}
	}
	return out
}

// Holds is whether some tab is holding a market on this board.
func (b *Board) Holds(sym domain.Symbol) bool {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return b.refs[sym] > 0
}

// LastPrint is the last trade on one market, with the time it happened.
//
// The time is the point. Last() answers "what is it worth", which is all a
// watchlist row needs, and an order needs the second half of that sentence:
// whether the number is still about now. A price with no age beside it cannot
// be told apart from a price this socket stopped receiving.
func (b *Board) LastPrint(sym domain.Symbol) (Print, bool) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	p, ok := b.last[sym]
	return p, ok
}

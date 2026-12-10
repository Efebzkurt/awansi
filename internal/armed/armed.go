// Package armed watches the entries waiting to fill that carry a bracket.
//
// An entry placed with a target and a stop rests at the venue with neither:
// they close a position, and there is none until it fills. The daemon places
// them the moment it hears of the fill. It used to hear on each account's own
// socket, and Hyperliquid allows one IP ten of those, so the daemon no longer
// holds them; the browser does, and says so when it sees a fill, see the
// observed endpoint. Nobody's browser is open at three in the morning, which
// is when a resting limit fills as often as any other time. This is what
// notices then.
//
// It asks the venue about one order at a time, two weight on Hyperliquid, and
// only when there is reason to: the market's last trades have come within a
// band of the order's level, checked every second from the trade feed the
// daemon already holds for the watchlist. Far from its level an entry is asked
// about every five minutes, the net under a feed that missed a print. The
// answer is recorded by the account exactly as a socket's would be, and a fill
// gets its bracket there, once, by the ledger's claim.
package armed

import (
	"context"
	"log/slog"
	"math"
	"math/rand"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// Entries is where the watched orders come from: the ledger.
type Entries interface {
	ArmedEntries(ctx context.Context) ([]store.OrderRow, error)
}

// Observer asks the venue about one order and records the answer.
type Observer interface {
	Observe(ctx context.Context, k account.Key, row store.OrderRow) (domain.Order, error)
}

// Prices is the trade feed: a hold on a market, and its prints since a mark.
type Prices interface {
	Watch(ctx context.Context, syms []domain.Symbol) func()
	TapeSince(sym domain.Symbol, after int64) []feed.TapePrint
}

// The pace. Var rather than const so a test runs in milliseconds.
var (
	// tick is how often the feed is read against the levels.
	tick = time.Second
	// reload is how often the list of entries is read from the ledger. An
	// entry placed since is picked up at most this late; the place answer
	// itself covers one that filled on arrival.
	reload = 10 * time.Second
	// near is how often an entry whose price is at its level is asked about.
	near = 3 * time.Second
	// far is how often one nowhere near it is.
	far = 5 * time.Minute
	// settleWindow is how long an entry is still asked about at the near pace
	// after the price was last at its level: a fill is reported a moment after
	// the trade that made it.
	settleWindow = 15 * time.Second
	// perMinute caps the questions, a share of the IP's budget kept for this
	// whatever the market does. The nearest entries are asked first.
	perMinute = 100
)

// band is how close the last trades have to come to a level for the entry to
// be asked about: a tenth of a percent, or a quarter for a stop, which fires
// on the mark rather than on a trade and can trigger while the trades are a
// little short of it.
func band(row store.OrderRow) float64 {
	if row.Type == domain.Stop {
		return 0.0025
	}
	return 0.001
}

// level is the price an entry waits for: a stop's trigger, a limit's price.
func level(row store.OrderRow) float64 {
	if row.Type == domain.Stop && row.TriggerPrice > 0 {
		return row.TriggerPrice
	}
	return row.Price
}

// reached reports whether trades between lo and hi have come near enough to an
// entry's level that it may have filled. A buy limit fills on a trade at or
// under its price, a sell limit at or over; a buy stop fires on a rise to its
// trigger and a sell stop on a fall.
func reached(row store.OrderRow, lo, hi float64) bool {
	lv := level(row)
	if lv <= 0 || lo <= 0 {
		return false
	}
	b := lv * band(row)
	buyLimit := row.Side == domain.Buy && row.Type != domain.Stop
	sellStop := row.Side == domain.Sell && row.Type == domain.Stop
	if buyLimit || sellStop {
		return lo <= lv+b
	}
	return hi >= lv-b
}

// distance is how far the last trade is from an entry's level, as a fraction,
// for asking the nearest first when the budget is short.
func distance(row store.OrderRow, last float64) float64 {
	lv := level(row)
	if lv <= 0 || last <= 0 {
		return math.Inf(1)
	}
	return math.Abs(last-lv) / lv
}

// Watcher is the loop. Zero values are not usable; see New.
type Watcher struct {
	entries Entries
	observe Observer
	prices  map[domain.Venue]Prices
	log     *slog.Logger
	now     func() time.Time

	mu      sync.Mutex
	watched map[uuid.UUID]*entry
	holds   map[domain.Venue]map[domain.Symbol]func()
	seq     map[domain.Venue]map[domain.Symbol]int64
	spent   []time.Time
}

// entry is one order being watched and what is known about it here.
type entry struct {
	row     store.OrderRow
	asked   time.Time // when the venue was last asked
	nearAt  time.Time // when the trades were last at its level
	last    float64   // the last trade seen on its market
	pending bool      // a question is out
}

// New builds a watcher over the ledger, the accounts and each venue's trades.
func New(entries Entries, observe Observer, prices map[domain.Venue]Prices, log *slog.Logger) *Watcher {
	if log == nil {
		log = slog.Default()
	}
	return &Watcher{
		entries: entries, observe: observe, prices: prices,
		log: log.With("conn", "armed"), now: time.Now,
		watched: map[uuid.UUID]*entry{},
		holds:   map[domain.Venue]map[domain.Symbol]func(){},
		seq:     map[domain.Venue]map[domain.Symbol]int64{},
	}
}

// Run watches until ctx ends.
func (w *Watcher) Run(ctx context.Context) {
	defer w.releaseAll()
	w.load(ctx, true)
	t := time.NewTicker(tick)
	defer t.Stop()
	lastLoad := w.now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if w.now().Sub(lastLoad) >= reload {
			w.load(ctx, false)
			lastLoad = w.now()
		}
		w.step(ctx)
	}
}

// load reads the entries from the ledger: new ones are taken on, ones that
// have left it (filled, cancelled, bracketed) are let go, and the markets held
// on the feed follow. On the first load every entry is due within a minute,
// spread out, so a restart asks about what happened while it was down without
// asking about everything at once.
func (w *Watcher) load(ctx context.Context, first bool) {
	rows, err := w.entries.ArmedEntries(ctx)
	if err != nil {
		if ctx.Err() == nil {
			w.log.Warn("armed: listing entries", "err", err)
		}
		return
	}
	now := w.now()
	w.mu.Lock()
	keep := make(map[uuid.UUID]bool, len(rows))
	for _, r := range rows {
		keep[r.ID] = true
		if e, ok := w.watched[r.ID]; ok {
			e.row = r
			continue
		}
		e := &entry{row: r, asked: now}
		if first {
			// Due somewhere in the next minute rather than all at once.
			e.asked = now.Add(-far + time.Duration(rand.Int63n(int64(time.Minute))))
		} else {
			// New since the last read: asked once soon, in case it filled
			// between being placed and being listed.
			e.asked = now.Add(-far + near)
		}
		w.watched[r.ID] = e
	}
	for id := range w.watched {
		if !keep[id] {
			delete(w.watched, id)
		}
	}
	want := map[domain.Venue]map[domain.Symbol]bool{}
	for _, e := range w.watched {
		v := e.row.Venue
		if want[v] == nil {
			want[v] = map[domain.Symbol]bool{}
		}
		want[v][e.row.Symbol] = true
	}
	w.mu.Unlock()
	w.hold(ctx, want)
}

// hold keeps the feed subscribed to exactly the markets with a watched entry.
func (w *Watcher) hold(ctx context.Context, want map[domain.Venue]map[domain.Symbol]bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for v, syms := range want {
		p := w.prices[v]
		if p == nil {
			continue
		}
		if w.holds[v] == nil {
			w.holds[v] = map[domain.Symbol]func(){}
			w.seq[v] = map[domain.Symbol]int64{}
		}
		for s := range syms {
			if _, ok := w.holds[v][s]; ok {
				continue
			}
			w.holds[v][s] = p.Watch(ctx, []domain.Symbol{s})
			// Start from what is already on the tape, so the first tick reads
			// only what traded since.
			if prints := p.TapeSince(s, 0); len(prints) > 0 {
				w.seq[v][s] = prints[len(prints)-1].Seq
			}
		}
	}
	for v, held := range w.holds {
		for s, release := range held {
			if !want[v][s] {
				release()
				delete(held, s)
				delete(w.seq[v], s)
			}
		}
	}
}

func (w *Watcher) releaseAll() {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, held := range w.holds {
		for _, release := range held {
			release()
		}
	}
	w.holds = map[domain.Venue]map[domain.Symbol]func(){}
}

// step reads what traded since the last tick on each held market and asks
// about the entries that are due, nearest first, within the budget.
func (w *Watcher) step(ctx context.Context) {
	now := w.now()
	w.mu.Lock()
	type span struct{ lo, hi, last float64 }
	seen := map[domain.Venue]map[domain.Symbol]span{}
	for v, held := range w.holds {
		p := w.prices[v]
		for s := range held {
			prints := p.TapeSince(s, w.seq[v][s])
			if len(prints) == 0 {
				continue
			}
			sp := span{lo: math.Inf(1), hi: math.Inf(-1)}
			for _, pr := range prints {
				sp.lo = math.Min(sp.lo, pr.Price)
				sp.hi = math.Max(sp.hi, pr.Price)
			}
			sp.last = prints[len(prints)-1].Price
			w.seq[v][s] = prints[len(prints)-1].Seq
			if seen[v] == nil {
				seen[v] = map[domain.Symbol]span{}
			}
			seen[v][s] = sp
		}
	}

	var due []*entry
	for _, e := range w.watched {
		if sp, ok := seen[e.row.Venue][e.row.Symbol]; ok {
			e.last = sp.last
			if reached(e.row, sp.lo, sp.hi) {
				e.nearAt = now
			}
		}
		if e.pending {
			continue
		}
		pace := far
		if !e.nearAt.IsZero() && now.Sub(e.nearAt) <= settleWindow {
			pace = near
		}
		if now.Sub(e.asked) >= pace {
			due = append(due, e)
		}
	}
	// The nearest first: when the budget runs short it is spent where a fill
	// is likeliest.
	sortByDistance(due)
	var asking []*entry
	for _, e := range due {
		if !w.spend(now) {
			break
		}
		e.pending = true
		e.asked = now
		asking = append(asking, e)
	}
	w.mu.Unlock()

	for _, e := range asking {
		go w.ask(ctx, e)
	}
}

// spend takes one question from the per-minute budget. Under w.mu.
func (w *Watcher) spend(now time.Time) bool {
	cut := now.Add(-time.Minute)
	i := 0
	for i < len(w.spent) && w.spent[i].Before(cut) {
		i++
	}
	w.spent = w.spent[i:]
	if len(w.spent) >= perMinute {
		return false
	}
	w.spent = append(w.spent, now)
	return true
}

// ask is one question to the venue about one entry. What it answers is
// recorded by the account, which places the bracket on a fill; this only
// decides whether to keep watching, and the next load decides that too.
func (w *Watcher) ask(ctx context.Context, e *entry) {
	qctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	o, err := w.observe.Observe(qctx, account.Key{UserID: e.row.UserID, Venue: e.row.Venue}, e.row)
	w.mu.Lock()
	defer w.mu.Unlock()
	e.pending = false
	if err != nil {
		if ctx.Err() == nil {
			w.log.Warn("armed: asking about an entry", "order", e.row.ID, "err", err)
		}
		return
	}
	if o.Status.Done() || o.FilledQty > 0 {
		w.log.Info("armed: entry moved", "order", e.row.ID, "symbol", e.row.Symbol,
			"status", o.Status, "filled", o.FilledQty)
		delete(w.watched, e.row.ID)
	}
}

func sortByDistance(list []*entry) {
	for i := 1; i < len(list); i++ {
		for j := i; j > 0 && distance(list[j].row, list[j].last) < distance(list[j-1].row, list[j-1].last); j-- {
			list[j], list[j-1] = list[j-1], list[j]
		}
	}
}

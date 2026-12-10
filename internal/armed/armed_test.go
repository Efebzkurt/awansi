package armed

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

type fakeEntries struct{ rows []store.OrderRow }

func (f *fakeEntries) ArmedEntries(context.Context) ([]store.OrderRow, error) { return f.rows, nil }

type fakeObserver struct {
	mu     sync.Mutex
	asked  []string
	answer domain.OrderStatus
}

func (f *fakeObserver) Observe(_ context.Context, _ account.Key, row store.OrderRow) (domain.Order, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, row.VenueOrderID)
	st := f.answer
	if st == "" {
		st = domain.StatusOpen
	}
	return domain.Order{VenueOrderID: row.VenueOrderID, Status: st}, nil
}

func (f *fakeObserver) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.asked)
}

type fakeTape struct {
	mu     sync.Mutex
	prints map[domain.Symbol][]feed.TapePrint
	seq    int64
	held   map[domain.Symbol]int
}

func (f *fakeTape) Watch(_ context.Context, syms []domain.Symbol) func() {
	f.mu.Lock()
	for _, s := range syms {
		f.held[s]++
	}
	f.mu.Unlock()
	return func() {
		f.mu.Lock()
		for _, s := range syms {
			f.held[s]--
		}
		f.mu.Unlock()
	}
}

func (f *fakeTape) TapeSince(sym domain.Symbol, after int64) []feed.TapePrint {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []feed.TapePrint
	for _, p := range f.prints[sym] {
		if p.Seq > after {
			out = append(out, p)
		}
	}
	return out
}

func (f *fakeTape) trade(sym domain.Symbol, px ...float64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, p := range px {
		f.seq++
		f.prints[sym] = append(f.prints[sym], feed.TapePrint{Seq: f.seq, Price: p})
	}
}

// rig is a watcher on a clock the test moves, with the entries given.
func rig(t *testing.T, rows ...store.OrderRow) (*Watcher, *fakeObserver, *fakeTape, *time.Time) {
	t.Helper()
	tape := &fakeTape{prints: map[domain.Symbol][]feed.TapePrint{}, held: map[domain.Symbol]int{}}
	obs := &fakeObserver{}
	w := New(&fakeEntries{rows: rows}, obs, map[domain.Venue]Prices{domain.Hyperliquid: tape},
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	now := time.Unix(1_800_000_000, 0)
	w.now = func() time.Time { return now }
	return w, obs, tape, &now
}

func buyLimit(px float64) store.OrderRow {
	return store.OrderRow{ID: uuid.New(), UserID: uuid.New(), Venue: domain.Hyperliquid, Symbol: "HYPEUSDC",
		VenueOrderID: "V-1", Purpose: domain.PurposeEntry, Side: domain.Buy, Type: domain.Limit,
		Price: px, Qty: 0.17, TakeProfit: 64.3, StopLoss: 62.7, Status: domain.StatusOpen}
}

// ask runs one tick and waits for the questions it sent to land.
func tickOnce(w *Watcher, obs *fakeObserver, want int) {
	w.step(context.Background())
	deadline := time.Now().Add(time.Second)
	for obs.count() < want && time.Now().Before(deadline) {
		time.Sleep(2 * time.Millisecond)
	}
	time.Sleep(5 * time.Millisecond)
}

// Far from its level, an entry costs nothing: the trades are read, the venue
// is not asked.
func TestAnEntryFarFromItsPriceIsNotAskedAbout(t *testing.T) {
	w, obs, tape, now := rig(t, buyLimit(63.33))
	w.load(context.Background(), false)
	*now = now.Add(near) // past its first look
	tickOnce(w, obs, 1)
	base := obs.count()

	for i := 0; i < 30; i++ {
		*now = now.Add(time.Second)
		tape.trade("HYPEUSDC", 63.50, 63.48, 63.52)
		tickOnce(w, obs, base)
	}
	if n := obs.count(); n != base {
		t.Errorf("asked %d times about an entry the price never came near, want %d", n, base)
	}
	if tape.held["HYPEUSDC"] != 1 {
		t.Errorf("the market is held %d times, want once", tape.held["HYPEUSDC"])
	}
}

// A trade at the level, even one that is gone by the next tick, makes the
// entry due within seconds, and asked again while the price stays there.
func TestAnEntryIsAskedAboutWhenTheTradesReachIt(t *testing.T) {
	w, obs, tape, now := rig(t, buyLimit(63.33))
	w.load(context.Background(), false)
	*now = now.Add(near)
	tickOnce(w, obs, 1)
	base := obs.count()

	*now = now.Add(time.Second)
	tape.trade("HYPEUSDC", 63.40, 63.329, 63.41) // dipped through and back
	*now = now.Add(near)
	tickOnce(w, obs, base+1)
	if obs.count() != base+1 {
		t.Fatalf("a trade through the level asked %d times, want once", obs.count()-base)
	}
}

// Within the band counts, a hair short does not trigger on a limit but does on
// a stop, which fires on the mark.
func TestReached(t *testing.T) {
	lim := buyLimit(100)
	if !reached(lim, 100.05, 101) {
		t.Error("a buy limit at 100 with trades at 100.05 is near enough to ask")
	}
	if reached(lim, 100.2, 101) {
		t.Error("a buy limit at 100 with trades no lower than 100.2 is not")
	}
	sell := lim
	sell.Side = domain.Sell
	if !reached(sell, 98, 99.95) || reached(sell, 98, 99.8) {
		t.Error("a sell limit is reached from below")
	}
	stop := lim
	stop.Type, stop.TriggerPrice, stop.Price = domain.Stop, 100, 0
	if !reached(stop, 98, 99.8) {
		t.Error("a buy stop at 100 with trades at 99.8 is near enough to ask: it fires on the mark")
	}
	sellStop := stop
	sellStop.Side = domain.Sell
	if !reached(sellStop, 100.2, 101) || reached(sellStop, 100.5, 101) {
		t.Error("a sell stop is reached from above")
	}
}

// A fill ends the watch: the account has the order, and its bracket.
func TestAFilledEntryIsNoLongerWatched(t *testing.T) {
	w, obs, tape, now := rig(t, buyLimit(63.33))
	obs.answer = domain.StatusFilled
	w.load(context.Background(), false)
	*now = now.Add(time.Second)
	tape.trade("HYPEUSDC", 63.30)
	*now = now.Add(near)
	tickOnce(w, obs, 1)
	w.mu.Lock()
	n := len(w.watched)
	w.mu.Unlock()
	if n != 0 {
		t.Errorf("%d entries still watched after the venue said filled", n)
	}
}

// However many entries the market reaches at once, the questions stay inside
// this watcher's share of the IP's budget.
func TestTheQuestionsStayInsideTheBudget(t *testing.T) {
	was := perMinute
	perMinute = 3
	t.Cleanup(func() { perMinute = was })
	var rows []store.OrderRow
	for i := 0; i < 10; i++ {
		r := buyLimit(63.33)
		r.VenueOrderID = string(rune('A' + i))
		rows = append(rows, r)
	}
	w, obs, tape, now := rig(t, rows...)
	w.load(context.Background(), false)
	*now = now.Add(time.Second)
	tape.trade("HYPEUSDC", 63.30)
	*now = now.Add(near)
	tickOnce(w, obs, 3)
	if n := obs.count(); n != 3 {
		t.Errorf("asked %d in one minute, want the budget of 3", n)
	}
}

// A restart asks about every entry within the minute, spread rather than all
// at once: whatever filled while the daemon was down is found.
func TestARestartAsksAboutEveryEntryWithinAMinute(t *testing.T) {
	var rows []store.OrderRow
	for i := 0; i < 6; i++ {
		r := buyLimit(10 + float64(i))
		r.VenueOrderID = string(rune('A' + i))
		rows = append(rows, r)
	}
	w, obs, _, now := rig(t, rows...)
	w.load(context.Background(), true)
	tickOnce(w, obs, 0)
	first := obs.count()
	if first == len(rows) {
		t.Log("every entry happened to fall due at once; spread is random")
	}
	*now = now.Add(time.Minute)
	tickOnce(w, obs, len(rows))
	if n := obs.count(); n != len(rows) {
		t.Errorf("asked about %d of %d entries in the first minute after a restart", n, len(rows))
	}
}

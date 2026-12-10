package account

import (
	"context"
	"errors"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// fakeReads is the exchange's history, answered from memory.
//
// It refuses a trade listing that names no market, before anything is sent.
type fakeReads struct {
	mu       sync.Mutex
	income   []domain.Symbol
	trades   map[domain.Symbol][]domain.TradeRecord
	orders   map[domain.Symbol][]domain.OrderRecord
	byID     map[string]domain.OrderRecord // what OrderRecordByID finds
	fills    map[domain.Symbol][]domain.Fill
	failOn   map[domain.Symbol]error
	delisted map[domain.Symbol]bool
	reads    []read
	symbols  []domain.Symbol // every market MyTrades was asked about
	since    []int64         // and from when
	byIDErr  error
	// Whether each IncomeSymbols call, the first read of a pass, was marked
	// background. See exchange.Background.
	background []bool
}

type read struct {
	what     string
	sym      domain.Symbol
	from, to int64
}

func newFakeReads() *fakeReads {
	return &fakeReads{
		trades:   map[domain.Symbol][]domain.TradeRecord{},
		orders:   map[domain.Symbol][]domain.OrderRecord{},
		byID:     map[string]domain.OrderRecord{},
		fills:    map[domain.Symbol][]domain.Fill{},
		failOn:   map[domain.Symbol]error{},
		delisted: map[domain.Symbol]bool{},
	}
}

func (f *fakeReads) HistorySupported() bool { return true }

func (f *fakeReads) HistoryLimits() (time.Duration, time.Duration) { return 0, 0 }

func (f *fakeReads) Listed(_ context.Context, sym domain.Symbol) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return !f.delisted[sym]
}

func (f *fakeReads) IncomeSymbols(ctx context.Context, from, to int64) ([]domain.Symbol, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.background = append(f.background, exchange.IsBackground(ctx))
	f.reads = append(f.reads, read{"income", "", from, to})
	return append([]domain.Symbol(nil), f.income...), nil
}

func (f *fakeReads) TradeHistory(_ context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads = append(f.reads, read{"trades", sym, from, to})
	if err := f.failOn[sym]; err != nil {
		return nil, err
	}
	var out []domain.TradeRecord
	for _, t := range f.trades[sym] {
		if t.AtMS >= from && t.AtMS <= to {
			out = append(out, t)
		}
	}
	return out, nil
}

func (f *fakeReads) OrderHistory(_ context.Context, sym domain.Symbol, from, to int64) ([]domain.OrderRecord, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads = append(f.reads, read{"orders", sym, from, to})
	if err := f.failOn[sym]; err != nil {
		return nil, err
	}
	var out []domain.OrderRecord
	for _, o := range f.orders[sym] {
		if o.CreatedMS >= from && o.CreatedMS <= to {
			out = append(out, o)
		}
	}
	return out, nil
}

func (f *fakeReads) OrderRecordByID(_ context.Context, _ domain.OrderKind, _ domain.Symbol, id string) (domain.OrderRecord, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.byIDErr != nil {
		return domain.OrderRecord{}, false, f.byIDErr
	}
	o, ok := f.byID[id]
	return o, ok, nil
}

func (f *fakeReads) MyTrades(_ context.Context, sym domain.Symbol, since int64) ([]domain.Fill, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.symbols = append(f.symbols, sym)
	f.since = append(f.since, since)
	if sym == "" {
		return nil, errors.New("hyperliquid: my trades need a symbol")
	}
	return f.fills[sym], nil
}

// fakeArchive is the archive's tables in memory.
type fakeArchive struct {
	mu      sync.Mutex
	trades  map[string]domain.TradeRecord
	orders  map[string]domain.OrderRecord
	gone    map[string]bool
	symbols map[domain.Symbol]bool
	cov     store.Coverage
}

func newFakeArchive() *fakeArchive {
	return &fakeArchive{
		trades:  map[string]domain.TradeRecord{},
		orders:  map[string]domain.OrderRecord{},
		gone:    map[string]bool{},
		symbols: map[domain.Symbol]bool{},
		cov:     store.Coverage{},
	}
}

func okey(kind domain.OrderKind, sym domain.Symbol, id string) string {
	return string(kind) + ":" + string(sym) + ":" + id
}

func (a *fakeArchive) SaveHistoryTrades(_ context.Context, _ uuid.UUID, _ domain.Venue, rows []domain.TradeRecord) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, r := range rows {
		k := string(r.Symbol) + ":" + r.ID
		if _, ok := a.trades[k]; !ok {
			a.trades[k] = r
		}
	}
	return nil
}

func (a *fakeArchive) SaveHistoryOrders(_ context.Context, _ uuid.UUID, _ domain.Venue, rows []domain.OrderRecord) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, r := range rows {
		k := okey(r.Kind, r.Symbol, r.ID)
		if old, ok := a.orders[k]; ok && (old.Final() || a.gone[k]) {
			continue
		}
		a.orders[k] = r
	}
	return nil
}

func (a *fakeArchive) SettleHistoryOrder(_ context.Context, _ uuid.UUID, _ domain.Venue, sym domain.Symbol, id, status string, at int64) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	k := okey(domain.OrderKindPlain, sym, id)
	if o, ok := a.orders[k]; ok && !o.Final() {
		o.Status, o.UpdatedMS = status, at
		a.orders[k] = o
	}
	return nil
}

func (a *fakeArchive) MarkHistoryOrderGone(_ context.Context, _ uuid.UUID, _ domain.Venue, k store.OrderKey) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	key := okey(k.Kind, k.Symbol, k.ID)
	if o, ok := a.orders[key]; ok && !o.Final() {
		o.Status = store.StatusGone
		a.orders[key] = o
		a.gone[key] = true
	}
	return nil
}

func (a *fakeArchive) OpenHistoryOrders(context.Context, uuid.UUID, domain.Venue) ([]store.OrderKey, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []store.OrderKey
	for k, o := range a.orders {
		if !o.Final() && !a.gone[k] {
			out = append(out, store.OrderKey{Kind: o.Kind, Symbol: o.Symbol, ID: o.ID, CreatedMS: o.CreatedMS})
		}
	}
	return out, nil
}

func (a *fakeArchive) NoteHistorySymbols(_ context.Context, _ uuid.UUID, _ domain.Venue, syms []domain.Symbol, _ int64) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, s := range syms {
		if s != "" {
			a.symbols[s] = true
		}
	}
	return nil
}

func (a *fakeArchive) HistorySymbols(context.Context, uuid.UUID, domain.Venue) ([]domain.Symbol, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []domain.Symbol
	for s := range a.symbols {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

func (a *fakeArchive) HistoryCoverage(context.Context, uuid.UUID, domain.Venue) (store.Coverage, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := store.Coverage{}
	for kind, m := range a.cov {
		out[kind] = map[domain.Symbol]store.Interval{}
		for s, iv := range m {
			out[kind][s] = iv
		}
	}
	return out, nil
}

func (a *fakeArchive) SetHistoryCoverage(_ context.Context, _ uuid.UUID, _ domain.Venue, kind string, sym domain.Symbol, iv store.Interval) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cov[kind] == nil {
		a.cov[kind] = map[domain.Symbol]store.Interval{}
	}
	a.cov[kind][sym] = iv
	return nil
}

func (a *fakeArchive) HistoryTrades(_ context.Context, _ uuid.UUID, _ domain.Venue, sym domain.Symbol, from, to int64, _ store.HistoryCursor, limit int) ([]domain.TradeRecord, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []domain.TradeRecord
	for _, t := range a.trades {
		if t.AtMS >= from && t.AtMS <= to && (sym == "" || t.Symbol == sym) {
			out = append(out, t)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].AtMS > out[j].AtMS })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (a *fakeArchive) HistoryOrders(_ context.Context, _ uuid.UUID, _ domain.Venue, sym domain.Symbol, from, to int64, _ store.HistoryCursor, limit int) ([]domain.OrderRecord, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []domain.OrderRecord
	for k, o := range a.orders {
		if (o.Final() || a.gone[k]) && o.CreatedMS >= from && o.CreatedMS <= to && (sym == "" || o.Symbol == sym) {
			out = append(out, o)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedMS > out[j].CreatedMS })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func withHistory(t *testing.T) (*Account, *recordingLedger, *fakeReads, *fakeArchive) {
	t.Helper()
	a, led := standing(t)
	r, ar := newFakeReads(), newFakeArchive()
	a.reads, a.archive = r, ar
	return a, led, r, ar
}

// The fill repair asks one market at a time.
//
// It used to ask for every market at once, which can be refused before anything
// is sent, so a fill missed while the stream was down was never recovered. The fake refuses the same way.
func TestTheFillRepairAsksAboutEachMarketWithAPosition(t *testing.T) {
	a, led, r, _ := withHistory(t)
	a.handle(domain.AccountEvent{Kind: domain.AccountPosition, Venue: domain.Hyperliquid,
		Position: &domain.Position{Symbol: "XRPUSDT", Qty: 25, Side: domain.Buy}})
	r.fills["XRPUSDT"] = []domain.Fill{{VenueTradeID: "3303224849", Venue: domain.Hyperliquid,
		Symbol: "XRPUSDT", Side: domain.Buy, Price: 1.306, Qty: 4.3, AtMS: 1}}

	a.repairFills(context.Background())

	for _, s := range r.symbols {
		if s == "" {
			t.Error("the repair asked for trades without naming a market")
		}
	}
	led.mu.Lock()
	defer led.mu.Unlock()
	if !led.fills[":3303224849"] {
		t.Error("a fill the stream missed was not recovered")
	}
}

// With nothing open and nothing live in the ledger there is nothing a missed
// fill could matter on, and nothing is asked. This runs every thirty seconds.
func TestTheFillRepairAsksNothingWhenNothingIsOpen(t *testing.T) {
	a, _, r, _ := withHistory(t)
	a.repairFills(context.Background())
	if len(r.symbols) != 0 {
		t.Errorf("asked about %v with nothing open", r.symbols)
	}
}

func TestAReadContinuesFromWhereTheLastEnded(t *testing.T) {
	floor := int64(1000)
	for _, c := range []struct {
		name string
		prev store.Interval
		ok   bool
		want int64
	}{
		{"nothing on file", store.Interval{}, false, floor},
		{"on file and current", store.Interval{From: 2000, To: 50000}, true, 49000},
		{"on file, ended past the edge", store.Interval{From: 10, To: 500}, true, floor},
		{"on file, the overlap would cross the edge", store.Interval{From: 10, To: 1500}, true, floor},
	} {
		if got := readStart(c.prev, c.ok, floor); got != c.want {
			t.Errorf("%s: start %d, want %d", c.name, got, c.want)
		}
	}
}

// A span grows only across reads that join it. A gap is never papered over.
func TestASpanGrowsOnlyWhenTheReadJoinsIt(t *testing.T) {
	for _, c := range []struct {
		name     string
		prev     store.Interval
		ok       bool
		from, to int64
		want     store.Interval
	}{
		{"first read", store.Interval{}, false, 100, 200, store.Interval{From: 100, To: 200}},
		{"overlapping", store.Interval{From: 100, To: 200}, true, 199, 300, store.Interval{From: 100, To: 300}},
		{"touching", store.Interval{From: 100, To: 200}, true, 201, 300, store.Interval{From: 100, To: 300}},
		{"after a gap", store.Interval{From: 100, To: 200}, true, 202, 300, store.Interval{From: 202, To: 300}},
		{"starting before the old span", store.Interval{From: 100, To: 200}, true, 50, 300, store.Interval{From: 50, To: 300}},
	} {
		if got := nextSpan(c.prev, c.ok, c.from, c.to); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
}

// The account is complete only where every market is, and never beyond what
// the income history has been read to, since that is how markets are found.
func TestTheAccountIsCompleteOnlyWhereEveryMarketIs(t *testing.T) {
	cov := store.Coverage{
		store.CoverIncome: {"": {From: 0, To: 1000}},
		store.CoverTrades: {"BTCUSDT": {From: 100, To: 900}, "XRPUSDT": {From: 50, To: 1200}},
	}
	span, ok := accountSpan(cov, store.CoverTrades, []domain.Symbol{"BTCUSDT", "XRPUSDT"})
	if !ok || span != (store.Interval{From: 100, To: 900}) {
		t.Errorf("span %+v %v, want 100..900", span, ok)
	}
	// A market known and not yet read means nothing is complete.
	if _, ok := accountSpan(cov, store.CoverTrades, []domain.Symbol{"BTCUSDT", "DOGEUSDT"}); ok {
		t.Error("complete while a known market has never been read")
	}
	// No income read means no market can be known to be missing.
	delete(cov, store.CoverIncome)
	if _, ok := accountSpan(cov, store.CoverTrades, nil); ok {
		t.Error("complete with the income history never read")
	}
}

// What a tab is told about a range it asks for.
func TestATabIsToldWhatItsRangeCannotShow(t *testing.T) {
	cov := store.Coverage{
		store.CoverIncome: {"": {From: 1000, To: 9000}},
		store.CoverTrades: {"BTCUSDT": {From: 1000, To: 9000}},
	}
	syms := []domain.Symbol{"BTCUSDT"}

	span, notes, ok := showable(cov, store.CoverTrades, syms, 2000, 8000)
	if !ok || span != (store.Interval{From: 2000, To: 8000}) || len(notes) != 0 {
		t.Errorf("inside: %+v %v %v", span, notes, ok)
	}
	span, notes, ok = showable(cov, store.CoverTrades, syms, 0, 9000+readToSlack.Milliseconds()+1)
	if !ok || span != (store.Interval{From: 1000, To: 9000}) {
		t.Errorf("wider: %+v %v", span, ok)
	}
	if len(notes) != 2 || notes[0] != (Notice{Code: NoticeShownFrom, AtMS: 1000}) ||
		notes[1] != (Notice{Code: NoticeReadTo, AtMS: 9000}) {
		t.Errorf("wider: notices %+v", notes)
	}
	// A read that ended a moment before the request is not behind.
	if _, notes, _ := showable(cov, store.CoverTrades, syms, 2000, 9500); len(notes) != 0 {
		t.Errorf("a read half a second behind: %+v", notes)
	}
	if _, notes, ok := showable(store.Coverage{}, store.CoverTrades, syms, 0, 10); ok ||
		len(notes) != 1 || notes[0].Code != NoticeReading {
		t.Errorf("never read: %v %+v", ok, notes)
	}
}

func day(n int) int64 { return int64(n) * 24 * 60 * 60 * 1000 }

// A first pass reads the whole retention for every market, and records that
// cancelled orders without a fill are only complete for the last three days.
func TestAFirstPassReadsEveryMarketAcrossTheRetention(t *testing.T) {
	a, _, r, ar := withHistory(t)
	r.income = []domain.Symbol{"XRPUSDT"}
	now := time.Now().UnixMilli()
	r.trades["XRPUSDT"] = []domain.TradeRecord{{ID: "1", Symbol: "XRPUSDT", Side: domain.Buy,
		Price: "1.3060", Qty: "4.3", AtMS: now - day(10)}}
	r.orders["XRPUSDT"] = []domain.OrderRecord{{Kind: domain.OrderKindPlain, ID: "7", Symbol: "XRPUSDT",
		Side: domain.Buy, Type: "MARKET", Status: "FILLED", CreatedMS: now - day(10)}}

	if err := a.SyncHistory(context.Background(), time.Minute); err != nil {
		t.Fatal(err)
	}

	floor := now - historyRetention.Milliseconds()
	tr, ok := ar.cov.Get(store.CoverTrades, "XRPUSDT")
	if !ok || tr.From > floor+1000 || tr.From < floor-60000 {
		t.Errorf("trades read from %d, want the retention edge %d", tr.From, floor)
	}
	un, ok := ar.cov.Get(store.CoverOrdersUnfilled, "XRPUSDT")
	edge := un.To - unfilledKept.Milliseconds()
	if !ok || un.From != edge {
		t.Errorf("unfilled orders complete from %d, want three days back at %d", un.From, edge)
	}
	if len(ar.trades) != 1 || len(ar.orders) != 1 {
		t.Errorf("archived %d trades and %d orders, want 1 and 1", len(ar.trades), len(ar.orders))
	}
}

// A market that fails is not claimed, and the others still are. The failure is
// reported, so the pass is tried again soon.
func TestAMarketThatFailsIsNotClaimed(t *testing.T) {
	a, _, r, ar := withHistory(t)
	r.income = []domain.Symbol{"BTCUSDT", "XRPUSDT"}
	r.failOn["BTCUSDT"] = errors.New("-1003 too many requests")

	if err := a.SyncHistory(context.Background(), time.Minute); err == nil {
		t.Error("a pass with a failed market reported success")
	}
	if _, ok := ar.cov.Get(store.CoverTrades, "BTCUSDT"); ok {
		t.Error("a market that failed was claimed as read")
	}
	if _, ok := ar.cov.Get(store.CoverTrades, "XRPUSDT"); !ok {
		t.Error("a market that was read was not claimed")
	}
	syms, _ := ar.HistorySymbols(context.Background(), uuid.Nil, domain.Hyperliquid)
	if _, ok := accountSpan(ar.cov, store.CoverTrades, syms); ok {
		t.Error("the account was called complete with a market unread")
	}
}

// The next pass reads only what is new, from a second before the last ended.
func TestTheNextPassReadsOnlyWhatIsNew(t *testing.T) {
	a, _, r, ar := withHistory(t)
	r.income = []domain.Symbol{"XRPUSDT"}
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	first, _ := ar.cov.Get(store.CoverTrades, "XRPUSDT")
	r.reads = nil
	time.Sleep(5 * time.Millisecond)
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	for _, rd := range r.reads {
		if rd.what == "trades" && rd.from != first.To-overlapMS {
			t.Errorf("second read from %d, want %d", rd.from, first.To-overlapMS)
		}
	}
	second, _ := ar.cov.Get(store.CoverTrades, "XRPUSDT")
	if second.From != first.From || second.To <= first.To {
		t.Errorf("span went from %+v to %+v", first, second)
	}
}

// An order archived open that the exchange has since deleted is recorded as
// gone, and one it still has is brought up to date.
func TestAnOrderLastSeenOpenIsAskedAboutAgain(t *testing.T) {
	a, _, r, ar := withHistory(t)
	ctx := context.Background()
	_ = ar.SaveHistoryOrders(ctx, uuid.Nil, domain.Hyperliquid, []domain.OrderRecord{
		{Kind: domain.OrderKindPlain, ID: "1", Symbol: "BTCUSDT", Status: "NEW", CreatedMS: 5},
		{Kind: domain.OrderKindPlain, ID: "2", Symbol: "BTCUSDT", Status: "NEW", CreatedMS: 6},
	})
	r.byID["2"] = domain.OrderRecord{Kind: domain.OrderKindPlain, ID: "2", Symbol: "BTCUSDT",
		Status: "FILLED", ExecutedQty: "0.001", CreatedMS: 6}

	if err := a.refreshOpenHistory(ctx); err != nil {
		t.Fatal(err)
	}
	if o := ar.orders[okey(domain.OrderKindPlain, "BTCUSDT", "1")]; o.Status != store.StatusGone {
		t.Errorf("a deleted order is %s, want %s", o.Status, store.StatusGone)
	}
	if o := ar.orders[okey(domain.OrderKindPlain, "BTCUSDT", "2")]; o.Status != "FILLED" {
		t.Errorf("a filled order is %s, want FILLED", o.Status)
	}
}

// An order still resting is not asked about. It is open, and that is known.
func TestARestingOrderIsNotAskedAbout(t *testing.T) {
	a, _, r, ar := withHistory(t)
	ctx := context.Background()
	_ = ar.SaveHistoryOrders(ctx, uuid.Nil, domain.Hyperliquid, []domain.OrderRecord{
		{Kind: domain.OrderKindPlain, ID: "9", Symbol: "BTCUSDT", Status: "NEW", CreatedMS: 5},
	})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: domain.Hyperliquid,
		Order: &domain.Order{VenueOrderID: "9", Symbol: "BTCUSDT", Status: domain.StatusOpen}})
	if err := a.refreshOpenHistory(ctx); err != nil {
		t.Fatal(err)
	}
	if o := ar.orders[okey(domain.OrderKindPlain, "BTCUSDT", "9")]; o.Status != "NEW" {
		t.Errorf("a resting order became %s", o.Status)
	}
	_ = r
}

// The stream's word on a cancelled order is written down, since the exchange
// may delete it before the next read, and the market is noted either way.
func TestTheStreamSettlesACancelledOrderAndNotesTheMarket(t *testing.T) {
	a, _, _, ar := withHistory(t)
	ctx := context.Background()
	_ = ar.SaveHistoryOrders(ctx, uuid.Nil, domain.Hyperliquid, []domain.OrderRecord{
		{Kind: domain.OrderKindPlain, ID: "3", Symbol: "DOGEUSDT", Status: "NEW", CreatedMS: 5},
	})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: domain.Hyperliquid, AtMS: 77,
		Order: &domain.Order{VenueOrderID: "3", Symbol: "DOGEUSDT", Status: domain.StatusCanceled}})

	o := ar.orders[okey(domain.OrderKindPlain, "DOGEUSDT", "3")]
	if o.Status != "CANCELED" || o.UpdatedMS != 77 {
		t.Errorf("order is %s at %d, want CANCELED at 77", o.Status, o.UpdatedMS)
	}
	if !ar.symbols["DOGEUSDT"] {
		t.Error("a market the stream named was not noted")
	}
}

// Nothing is shown until the first read is complete.
func TestNoRowsAreShownBeforeTheFirstReadCompletes(t *testing.T) {
	a, _, _, ar := withHistory(t)
	ctx := context.Background()
	_ = ar.SaveHistoryTrades(ctx, uuid.Nil, domain.Hyperliquid, []domain.TradeRecord{
		{ID: "1", Symbol: "BTCUSDT", AtMS: 50},
	})
	_ = ar.NoteHistorySymbols(ctx, uuid.Nil, domain.Hyperliquid, []domain.Symbol{"BTCUSDT"}, 1)
	page, err := a.TradesPage(ctx, 0, 100, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 0 || page.Covered != nil || len(page.Notices) != 1 || page.Notices[0].Code != NoticeReading {
		t.Errorf("before any read: %+v", page)
	}
}

func TestACursorRoundTrips(t *testing.T) {
	c := store.HistoryCursor{AtMS: 1789742278954, Symbol: "XRPUSDT", ID: "3305426234"}
	got, err := parseCursor(formatCursor(c))
	if err != nil || got != c {
		t.Errorf("%+v %v", got, err)
	}
	for _, bad := range []string{"x", "1:2", "abc:XRP:1", "0:XRP:1"} {
		if _, err := parseCursor(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}

// slowReads holds every trade read until released, so a tab can give up on a
// pass while it is running.
type slowReads struct {
	*fakeReads
	gate chan struct{}
}

func (s slowReads) TradeHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error) {
	select {
	case <-s.gate:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	return s.fakeReads.TradeHistory(ctx, sym, from, to)
}

// A tab that stops waiting does not take the pass down with it.
//
// It used to: every market after the one being read when the request timed out
// stayed behind, the same markets on every view, and the tab kept saying it
// was still reading them.
func TestATabThatStopsWaitingDoesNotCancelThePass(t *testing.T) {
	a, _, r, ar := withHistory(t)
	r.income = []domain.Symbol{"ADAUSDT", "XRPUSDT"}
	gate := make(chan struct{})
	a.reads = slowReads{r, gate}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := a.SyncHistory(ctx, time.Minute); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("SyncHistory = %v, want the tab's own deadline", err)
	}
	close(gate)

	// The pass the tab started finishes on its own.
	if err := a.SyncHistory(context.Background(), time.Minute); err != nil {
		t.Fatal(err)
	}
	for _, s := range []domain.Symbol{"ADAUSDT", "XRPUSDT"} {
		if _, ok := ar.cov.Get(store.CoverTrades, s); !ok {
			t.Errorf("%s was not read after the tab gave up", s)
		}
	}
}

// The market furthest behind is read first, and one never read before that.
func TestTheStalestMarketIsReadFirst(t *testing.T) {
	cov := store.Coverage{
		store.CoverTrades: {"ADAUSDT": {To: 900}, "BTCUSDT": {To: 100}, "XRPUSDT": {To: 500}},
		store.CoverOrders: {"ADAUSDT": {To: 900}, "BTCUSDT": {To: 800}, "XRPUSDT": {To: 400}},
	}
	syms := []domain.Symbol{"ADAUSDT", "BTCUSDT", "DOGEUSDT", "XRPUSDT"}
	stalestFirst(cov, syms)
	want := []domain.Symbol{"DOGEUSDT", "BTCUSDT", "XRPUSDT", "ADAUSDT"}
	for i := range want {
		if syms[i] != want[i] {
			t.Fatalf("order %v, want %v", syms, want)
		}
	}
}

// A tab is answered from the archive at once. A read that is due is started
// and reported as pending, never waited for.
func TestATabIsAnsweredWithoutWaitingOnTheExchange(t *testing.T) {
	a, _, r, _ := withHistory(t)
	r.income = []domain.Symbol{"XRPUSDT"}
	gate := make(chan struct{})
	a.reads = slowReads{r, gate}

	began := time.Now()
	pending, _, err := a.RefreshHistory(context.Background(), time.Minute)
	if err != nil || !pending {
		t.Fatalf("pending %v, err %v; want a read started", pending, err)
	}
	if waited := time.Since(began); waited > 500*time.Millisecond {
		t.Errorf("the tab waited %s for the exchange", waited)
	}
	close(gate)
	if err := a.SyncHistory(context.Background(), time.Minute); err != nil {
		t.Fatal(err)
	}
	pending, failed, err := a.RefreshHistory(context.Background(), time.Minute)
	if err != nil || pending || failed != nil {
		t.Errorf("after the read: pending %v, failed %v, err %v; want current", pending, failed, err)
	}
}

// A part-filled order the stream reports cancelled is left for the next read,
// which brings its fill. Settled from the stream it was final with the fill
// the archive last saw, none, and the read could no longer correct it.
func TestAPartFilledCancelIsLeftForTheReadToSettle(t *testing.T) {
	a, _, r, ar := withHistory(t)
	ctx := context.Background()
	_ = ar.SaveHistoryOrders(ctx, uuid.Nil, domain.Hyperliquid, []domain.OrderRecord{
		{Kind: domain.OrderKindPlain, ID: "8", Symbol: "XRPUSDT", Status: "NEW", ExecutedQty: "0", OrigQty: "65", CreatedMS: 5},
	})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: domain.Hyperliquid, AtMS: 9,
		Order: &domain.Order{VenueOrderID: "8", Symbol: "XRPUSDT", Status: domain.StatusCanceled, FilledQty: 4.3}})
	if o := ar.orders[okey(domain.OrderKindPlain, "XRPUSDT", "8")]; o.Final() {
		t.Fatalf("a part-filled cancel was settled from the stream as %+v", o)
	}
	r.byID["8"] = domain.OrderRecord{Kind: domain.OrderKindPlain, ID: "8", Symbol: "XRPUSDT",
		Status: "CANCELED", ExecutedQty: "4.3", OrigQty: "65", AvgPrice: "1.306", CreatedMS: 5}
	if err := a.refreshOpenHistory(ctx); err != nil {
		t.Fatal(err)
	}
	if o := ar.orders[okey(domain.OrderKindPlain, "XRPUSDT", "8")]; o.ExecutedQty != "4.3" || o.Status != "CANCELED" {
		t.Errorf("after the read: %+v, want CANCELED with 4.3 filled", o)
	}
}

// A delisted market is dropped from the reading instead of failing every pass
// after it, and the rest of the account is still called complete.
func TestADelistedMarketDoesNotFailEveryPass(t *testing.T) {
	a, _, r, ar := withHistory(t)
	r.income = []domain.Symbol{"GONEUSDT", "XRPUSDT"}
	r.failOn["GONEUSDT"] = errors.New("-1121 Invalid symbol.")
	r.delisted["GONEUSDT"] = true

	if err := a.SyncHistory(context.Background(), time.Minute); err != nil {
		t.Fatalf("a pass with a delisted market failed: %v", err)
	}
	page, err := a.TradesPage(context.Background(), 0, time.Now().UnixMilli(), "", "")
	if err != nil {
		t.Fatal(err)
	}
	if page.Covered == nil {
		t.Errorf("the account was not called complete: %+v", page.Notices)
	}
	_ = ar
}

// A market that fails and is still listed is a real failure, and is reported.
func TestAListedMarketThatFailsIsStillAFailure(t *testing.T) {
	a, _, r, _ := withHistory(t)
	r.income = []domain.Symbol{"BTCUSDT"}
	r.failOn["BTCUSDT"] = errors.New("-1003 too many requests")
	if err := a.SyncHistory(context.Background(), time.Minute); err == nil {
		t.Error("a listed market that could not be read was not reported")
	}
}

// One order that cannot be asked about does not fail the pass, and stays off
// the history rather than being shown with a status nobody confirmed.
func TestAnOrderThatCannotBeAskedAboutDoesNotFailThePass(t *testing.T) {
	a, _, r, ar := withHistory(t)
	ctx := context.Background()
	_ = ar.SaveHistoryOrders(ctx, uuid.Nil, domain.Hyperliquid, []domain.OrderRecord{
		{Kind: domain.OrderKindAlgo, ID: "77", Symbol: "BTCUSDT", Status: "NEW", CreatedMS: 5},
	})
	r.byIDErr = errors.New("-1000 unknown error")
	if err := a.refreshOpenHistory(ctx); err != nil {
		t.Errorf("refresh failed on one order: %v", err)
	}
	if o := ar.orders[okey(domain.OrderKindAlgo, "BTCUSDT", "77")]; o.Final() {
		t.Errorf("an unconfirmed order became %s", o.Status)
	}
}

// The repair never asks from further back than one listing reads. It used to
// ask from the last fill on file, and after a week's gap it read the same
// empty week on every tick.
func TestTheFillRepairNeverReachesBackPastOneListing(t *testing.T) {
	a, _, r, _ := withHistory(t)
	a.handle(domain.AccountEvent{Kind: domain.AccountPosition, Venue: domain.Hyperliquid,
		Position: &domain.Position{Symbol: "XRPUSDT", Qty: 1, Side: domain.Buy}})
	a.repairFills(context.Background())
	if len(r.since) == 0 {
		t.Fatal("nothing was asked")
	}
	floor := time.Now().Add(-repairReach - time.Minute).UnixMilli()
	for _, s := range r.since {
		if s < floor {
			t.Errorf("asked from %s, more than %s back", time.UnixMilli(s), repairReach)
		}
	}
}

// One market's history is judged on that market alone: a market still being
// read does not hold back one that is complete, and only its rows are shown.
func TestOneMarketIsJudgedOnItsOwn(t *testing.T) {
	a, _, r, ar := withHistory(t)
	now := time.Now().UnixMilli()
	r.income = []domain.Symbol{"BTCUSDT", "XRPUSDT"}
	r.trades["XRPUSDT"] = []domain.TradeRecord{{ID: "1", Symbol: "XRPUSDT", Side: domain.Buy, Price: "1", Qty: "1", AtMS: now - day(1)}}
	r.trades["BTCUSDT"] = []domain.TradeRecord{{ID: "2", Symbol: "BTCUSDT", Side: domain.Buy, Price: "1", Qty: "1", AtMS: now - day(1)}}
	r.failOn["BTCUSDT"] = errors.New("-1003 too many requests")
	_ = a.SyncHistory(context.Background(), time.Minute)

	all, err := a.TradesPage(context.Background(), now-day(7), now, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if all.Covered != nil {
		t.Error("every market was called complete with BTCUSDT unread")
	}
	xrp, err := a.TradesPage(context.Background(), now-day(7), now, "XRPUSDT", "")
	if err != nil {
		t.Fatal(err)
	}
	if xrp.Covered == nil || len(xrp.Rows) != 1 || xrp.Rows[0].Symbol != "XRPUSDT" {
		t.Errorf("XRPUSDT alone: covered %v, rows %+v", xrp.Covered, xrp.Rows)
	}
	if len(xrp.Symbols) != 2 {
		t.Errorf("the filter lists %v, want both markets", xrp.Symbols)
	}
	_ = ar
}

// The pass nobody is waiting on yields to charts and orders; the one a tab
// asked for does not. Opening Trade History on Hyperliquid showed it minutes
// behind for twenty-five seconds, because the pass the tab started waited
// behind the charts like the periodic one.
func TestOnlyThePeriodicPassIsBackground(t *testing.T) {
	a, _, r, _ := withHistory(t)
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	a.hist.mu.Lock()
	a.hist.next = time.Time{}
	a.hist.mu.Unlock()
	a.kickHistory(context.Background())
	a.hist.mu.Lock()
	running := a.hist.running
	a.hist.mu.Unlock()
	if running != nil {
		<-running
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.background) != 2 || r.background[0] || !r.background[1] {
		t.Errorf("passes marked background %v, want the tab's not and the periodic one so", r.background)
	}
}

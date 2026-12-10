package account

import (
	"context"
	"sort"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// A trade as the archive holds one, with the venue's position before it.
func tr(id string, at int64, sym domain.Symbol, side domain.Side, qty, px, start, fee, pnl string) domain.TradeRecord {
	return domain.TradeRecord{
		ID: id, AtMS: at, Symbol: sym, Side: side, Qty: qty, Price: px,
		StartPosition: start, Commission: fee, RealizedPnL: pnl,
	}
}

func onlyOne(t *testing.T, got []domain.PositionRecord) domain.PositionRecord {
	t.Helper()
	if len(got) != 1 {
		t.Fatalf("got %d positions, want 1: %+v", len(got), got)
	}
	return got[0]
}

// Buying 50 and then 50 more at another price is one position of 100, at the
// average of the two weighted by size, not two positions of 50.
func TestPositionsAddingIsOnePosition(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "DOGEUSDC", domain.Buy, "50", "0.20", "0", "0.01", "0"),
		tr("2", 2000, "DOGEUSDC", domain.Buy, "50", "0.30", "50", "0.01", "0"),
		tr("3", 3000, "DOGEUSDC", domain.Sell, "100", "0.40", "100", "0.02", "15"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	p := onlyOne(t, got)
	want := domain.PositionRecord{
		ID: "3", Symbol: "DOGEUSDC", Side: "long", OpenedMS: 1000, ClosedMS: 3000,
		EntryPrice: "0.25", ClosePrice: "0.4", ClosedQty: "100", MaxQty: "100",
		ClosingPnL: "15", Fees: "0.04", Funding: "0", RealizedPnL: "14.96", Fills: 3,
	}
	if p != want {
		t.Fatalf("got  %+v\nwant %+v", p, want)
	}
}

// Two fills in the same millisecond, as one order on Propr filled in two parts,
// are taken in the order their sizes follow from each other. Propr's trade ids
// are random, so the archive's order by id put the second part (from 0.03)
// ahead of the first (from flat), the sizes did not add up, and a stopped out
// position was left out of the history as one with a fill missing.
func TestPositionsFillsInOneMillisecondAreChained(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("urn:prp-trade:QGa7Kmh1ovwb", 2000, "BTCUSDC", domain.Buy, "0.02637", "45651", "0.03", "0", "0"),
		tr("urn:prp-trade:aUatfuQ5jAtH", 2000, "BTCUSDC", domain.Buy, "0.03", "45650", "0", "0", "0"),
		tr("urn:prp-trade:Z2zKqp7aqqo8", 3000, "BTCUSDC", domain.Sell, "0.05637", "45365", "0.05637", "0", "-16.09182"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	p := onlyOne(t, got)
	if p.OpenedMS != 2000 || p.ClosedMS != 3000 || p.ClosedQty != "0.05637" || p.Fills != 3 {
		t.Fatalf("got %+v", p)
	}
}

// Selling part leaves the position open, and an open position is not history.
// Once the rest goes it is one record, at the average of both sales.
func TestPositionsPartialCloseStaysOpenUntilFlat(t *testing.T) {
	trades := []domain.TradeRecord{
		tr("1", 1000, "ETHUSDC", domain.Sell, "2", "3000", "0", "0.6", "0"),
		tr("2", 2000, "ETHUSDC", domain.Buy, "1", "2900", "-2", "0.3", "100"),
	}
	got, err := closedPositions(trades, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Fatalf("a position still open was listed: %+v", got)
	}
	got, err = closedPositions(append(trades, tr("3", 3000, "ETHUSDC", domain.Buy, "1", "2800", "-1", "0.3", "200")), nil)
	if err != nil {
		t.Fatal(err)
	}
	p := onlyOne(t, got)
	if p.Side != "short" || p.ClosePrice != "2850" || p.ClosingPnL != "300" || p.MaxQty != "2" || p.Fills != 3 {
		t.Fatalf("got %+v", p)
	}
}

// Through zero in one fill: the long ends there and a short begins at the
// same price. The fee is shared by size, the closed PnL is the long's.
func TestPositionsFlipEndsOneAndStartsAnother(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "BTCUSDC", domain.Buy, "1", "100", "0", "1", "0"),
		tr("2", 2000, "BTCUSDC", domain.Sell, "3", "110", "1", "3", "10"),
		tr("3", 3000, "BTCUSDC", domain.Buy, "2", "105", "-2", "2", "10"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("got %d positions, want 2: %+v", len(got), got)
	}
	long, short := got[0], got[1]
	if long.Side != "long" || long.ClosedQty != "1" || long.Fees != "2" || long.ClosingPnL != "10" || long.ClosedMS != 2000 {
		t.Fatalf("the long: %+v", long)
	}
	if short.Side != "short" || short.OpenedMS != 2000 || short.EntryPrice != "110" || short.ClosedQty != "2" || short.Fees != "4" || short.MaxQty != "2" {
		t.Fatalf("the short: %+v", short)
	}
}

// Funding is the position's when it was paid while the position was held:
// not at the moment it opened, yes at the moment it closed, never another
// market's.
func TestPositionsFundingInsideTheirLife(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "SOLUSDC", domain.Buy, "10", "100", "0", "0", "0"),
		tr("2", 5000, "SOLUSDC", domain.Sell, "10", "100", "10", "0", "0"),
	}, []domain.FundingPayment{
		{Symbol: "SOLUSDC", AtMS: 1000, Amount: "-1"},
		{Symbol: "SOLUSDC", AtMS: 2000, Amount: "-0.5"},
		{Symbol: "SOLUSDC", AtMS: 5000, Amount: "0.25"},
		{Symbol: "SOLUSDC", AtMS: 6000, Amount: "-9"},
		{Symbol: "ETHUSDC", AtMS: 3000, Amount: "-9"},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := onlyOne(t, got)
	if p.Funding != "-0.25" || p.RealizedPnL != "-0.25" {
		t.Fatalf("funding %s, realized %s", p.Funding, p.RealizedPnL)
	}
}

// A position whose opening fill is not on file cannot have its entry worked
// out, and is left out rather than shown from part of it.
func TestPositionsOpenedBeforeTheOldestFillAreLeftOut(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "BTCUSDC", domain.Sell, "1", "100", "1", "0", "5"),
		tr("2", 2000, "BTCUSDC", domain.Buy, "1", "90", "0", "0", "0"),
		tr("3", 3000, "BTCUSDC", domain.Sell, "1", "95", "1", "0", "5"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if p := onlyOne(t, got); p.OpenedMS != 2000 {
		t.Fatalf("listed the one with no opening: %+v", p)
	}
}

// When the venue's size before a fill is not where the fills on file left it,
// one is missing, and that position is not shown with a hole in it.
func TestPositionsWithAMissingFillAreLeftOut(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "BTCUSDC", domain.Buy, "1", "100", "0", "0", "0"),
		tr("3", 3000, "BTCUSDC", domain.Sell, "2", "110", "2", "0", "20"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Fatalf("a position with a missing fill was listed: %+v", got)
	}
}

// A trade archived before the archive kept start positions says nothing about
// where its position stood, so the position it is part of is left out, and
// the next one, opened from flat on a trade that states it, is not.
func TestPositionsAcrossATradeWithNoStartPosition(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "BTCUSDC", domain.Buy, "1", "100", "0", "0", "0"),
		tr("2", 2000, "BTCUSDC", domain.Sell, "1", "110", "", "0", "10"),
		tr("3", 3000, "BTCUSDC", domain.Buy, "1", "105", "0", "0", "0"),
		tr("4", 4000, "BTCUSDC", domain.Sell, "1", "106", "1", "0", "1"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if p := onlyOne(t, got); p.OpenedMS != 3000 {
		t.Fatalf("got %+v", p)
	}
}

// An average that does not end is written two places past the finest price
// the market quoted, not to eighteen.
func TestPositionsAveragesToTheMarketsPrecision(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("1", 1000, "DOGEUSDC", domain.Buy, "10", "0.20", "0", "0", "0"),
		tr("2", 2000, "DOGEUSDC", domain.Buy, "10", "0.30", "10", "0", "0"),
		tr("3", 3000, "DOGEUSDC", domain.Buy, "10", "0.30", "20", "0", "0"),
		tr("4", 4000, "DOGEUSDC", domain.Sell, "30", "0.31", "30", "0", "1"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if p := onlyOne(t, got); p.EntryPrice != "0.2667" {
		t.Fatalf("entry %s, want 0.2667", p.EntryPrice)
	}
}

// The fakes with the parts the position history needs: a venue that reads
// funding, and an archive that keeps it and hands the trades back in order.

type fundingFakeReads struct {
	*fakeReads
	funding []domain.FundingPayment
	asked   []read
}

func (f *fundingFakeReads) FundingHistory(_ context.Context, from, to int64) ([]domain.FundingPayment, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, read{"funding", "", from, to})
	var out []domain.FundingPayment
	for _, p := range f.funding {
		if p.AtMS >= from && p.AtMS <= to {
			out = append(out, p)
		}
	}
	return out, nil
}

type positionFakeArchive struct {
	*fakeArchive
	funding map[string]domain.FundingPayment
}

func (a *positionFakeArchive) PositionTrades(_ context.Context, _ uuid.UUID, _ domain.Venue, to int64) ([]domain.TradeRecord, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []domain.TradeRecord
	for _, t := range a.trades {
		if t.AtMS <= to {
			out = append(out, t)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].AtMS < out[j].AtMS })
	return out, nil
}

func (a *positionFakeArchive) SaveHistoryFunding(_ context.Context, _ uuid.UUID, _ domain.Venue, rows []domain.FundingPayment) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, r := range rows {
		a.funding[string(r.Symbol)+"@"+time.UnixMilli(r.AtMS).String()] = r
	}
	return nil
}

func (a *positionFakeArchive) HistoryFunding(_ context.Context, _ uuid.UUID, _ domain.Venue, from, to int64) ([]domain.FundingPayment, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []domain.FundingPayment
	for _, r := range a.funding {
		if r.AtMS >= from && r.AtMS <= to {
			out = append(out, r)
		}
	}
	return out, nil
}

func withPositions(t *testing.T) (*Account, *fundingFakeReads, *positionFakeArchive) {
	t.Helper()
	a, _, r, ar := withHistory(t)
	fr := &fundingFakeReads{fakeReads: r}
	pa := &positionFakeArchive{fakeArchive: ar, funding: map[string]domain.FundingPayment{}}
	a.reads, a.archive = fr, pa
	return a, fr, pa
}

// A market archived before start positions were kept is read again over the
// whole span on file, once, so its fills get them; the pass after that reads
// only what is new, as before.
func TestAMarketArchivedWithoutStartPositionsIsReadAgainOnce(t *testing.T) {
	a, r, ar := withPositions(t)
	r.income = []domain.Symbol{"XRPUSDT"}
	now := time.Now().UnixMilli()
	old := store.Interval{From: now - 30*24*3600e3, To: now - 3600e3}
	ar.cov[store.CoverIncome] = map[domain.Symbol]store.Interval{"": old}
	ar.cov[store.CoverTrades] = map[domain.Symbol]store.Interval{"XRPUSDT": old}
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	var from int64 = -1
	for _, rd := range r.reads {
		if rd.what == "trades" && rd.sym == "XRPUSDT" {
			from = rd.from
		}
	}
	if from != old.From {
		t.Fatalf("read the market from %d, want the start of what is on file, %d", from, old.From)
	}
	if _, ok := ar.cov.Get(store.CoverStarts, "XRPUSDT"); !ok {
		t.Fatal("the market was not marked as read with start positions")
	}

	r.reads = nil
	time.Sleep(5 * time.Millisecond)
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	tc, _ := ar.cov.Get(store.CoverTrades, "XRPUSDT")
	for _, rd := range r.reads {
		if rd.what == "trades" && rd.from < tc.To-overlapMS-60e3 {
			t.Fatalf("read again from %d on the next pass, after it was marked", rd.from)
		}
	}
}

// The funding is archived by the pass, account wide, and read on from where
// the last read ended.
func TestThePassArchivesTheFunding(t *testing.T) {
	a, r, ar := withPositions(t)
	now := time.Now().UnixMilli()
	r.funding = []domain.FundingPayment{{Symbol: "BTCUSDC", AtMS: now - 3600e3, Amount: "-0.01"}}
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	if len(ar.funding) != 1 {
		t.Fatalf("archived %d payments, want 1", len(ar.funding))
	}
	fc, ok := ar.cov.Get(store.CoverFunding, "")
	if !ok || fc.To < now {
		t.Fatalf("funding coverage %+v, %v", fc, ok)
	}
	r.asked = nil
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	if len(r.asked) != 1 || r.asked[0].from != fc.To-overlapMS {
		t.Fatalf("second funding read %+v, want from %d", r.asked, fc.To-overlapMS)
	}
}

// The tab is answered from the archive: the positions the archived trades
// make, with the archived funding, and nothing asked of the venue.
func TestThePositionsAreReadFromTheArchive(t *testing.T) {
	a, r, _ := withPositions(t)
	now := time.Now().UnixMilli()
	r.income = []domain.Symbol{"BTCUSDC"}
	r.trades["BTCUSDC"] = []domain.TradeRecord{
		tr("1", now-7200e3, "BTCUSDC", domain.Buy, "1", "100", "0", "0.1", "0"),
		tr("2", now-3600e3, "BTCUSDC", domain.Sell, "1", "110", "1", "0.1", "10"),
	}
	r.funding = []domain.FundingPayment{{Symbol: "BTCUSDC", AtMS: now - 5400e3, Amount: "-0.3"}}
	if err := a.SyncHistory(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	r.reads, r.asked = nil, nil

	page, err := a.PositionsPage(context.Background(), now-24*3600e3, now, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(r.reads) != 0 || len(r.asked) != 0 {
		t.Fatalf("the tab asked the venue: %+v %+v", r.reads, r.asked)
	}
	if page.Covered == nil {
		t.Fatal("no covered span")
	}
	p := onlyOne(t, page.Rows)
	if p.RealizedPnL != "9.5" || p.Funding != "-0.3" || p.Fees != "0.2" {
		t.Fatalf("got %+v", p)
	}
	if len(page.Symbols) != 1 || page.Symbols[0] != "BTCUSDC" {
		t.Fatalf("symbols %v", page.Symbols)
	}
	other, err := a.PositionsPage(context.Background(), now-24*3600e3, now, "ETHUSDC", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(other.Rows) != 0 {
		t.Fatalf("another market's position listed: %+v", other.Rows)
	}
}

// Propr's trades, as propr.TradeHistory archives them, rebuild Propr's own
// closed position to the digit: /positions?status=closed said entry 59287,
// realizedPnl -0.05454 and cumulativeTradingFees 0.053867 (read 2026-12-02).
func TestPositionsFromProprTradesMatchProprsClosedPosition(t *testing.T) {
	got, err := closedPositions([]domain.TradeRecord{
		tr("urn:prp-trade:open", 1796079184003, "BTCUSDC", domain.Buy, "0.00101", "59287", "0", "0.026946", "0"),
		tr("urn:prp-trade:close", 1796079227360, "BTCUSDC", domain.Sell, "0.00101", "59233", "0.00101", "0.026921", "-0.05454"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	p := onlyOne(t, got)
	if p.EntryPrice != "59287" || p.ClosingPnL != "-0.05454" || p.Fees != "0.053867" || p.Side != "long" {
		t.Fatalf("got %+v", p)
	}
}

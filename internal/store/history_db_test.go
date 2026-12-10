package store

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// These run against a real Postgres, because what they check is Postgres:
// that a NUMERIC column gives back the exact digits it was given, and that the
// upsert rules hold. Set AWANSI_TEST_DATABASE_URL to a database that can be
// written freely, never the dev or production one:
//
//	docker exec awansi-local-db-1 createdb -U awansi awansi_test
//	AWANSI_TEST_DATABASE_URL=postgres://awansi:awansi@127.0.0.1:5433/awansi_test?sslmode=disable
func testStore(t *testing.T) (*Store, uuid.UUID) {
	t.Helper()
	dsn := os.Getenv("AWANSI_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("AWANSI_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	s, err := Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if err := Migrate(ctx, s.DB); err != nil {
		t.Fatal(err)
	}
	id := uuid.New()
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO users (id) VALUES ($1)`, id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.DB.Exec(`DELETE FROM users WHERE id = $1`, id) })
	return s, id
}

// Every figure comes back as the exchange wrote it, trailing zeros and all.
func TestHistoryFiguresComeBackDigitForDigit(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	in := domain.TradeRecord{ID: "3305426234", OrderID: "160260157235", Symbol: "XRPUSDT",
		Side: domain.Buy, PositionSide: "BOTH", Price: "1.37570", Qty: "124.2",
		QuoteQty: "170.86194", Commission: "0.03417238", CommissionAsset: "USDT",
		RealizedPnL: "0", Maker: true, AtMS: 1789742280081}
	if err := s.SaveHistoryTrades(ctx, uid, domain.Hyperliquid, []domain.TradeRecord{in}); err != nil {
		t.Fatal(err)
	}
	got, err := s.HistoryTrades(ctx, uid, domain.Hyperliquid, "", 0, 1<<62, HistoryCursor{}, 10)
	if err != nil || len(got) != 1 {
		t.Fatalf("%v %v", got, err)
	}
	// The direction was not given, so the read works it out from the side and
	// the position; every other figure comes back untouched.
	want := in
	want.Dir = "Open Long"
	if got[0] != want {
		t.Errorf("got  %+v\nwant %+v", got[0], want)
	}
}

// A final order is never overwritten, and an open one is.
func TestAFinalOrderIsNeverOverwritten(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	open := domain.OrderRecord{Kind: domain.OrderKindPlain, ID: "1", Symbol: "BTCUSDT",
		Side: domain.Buy, Type: "LIMIT", Price: "60000.00", OrigQty: "0.010", ExecutedQty: "0",
		Status: "NEW", CreatedMS: 100}
	if err := s.SaveHistoryOrders(ctx, uid, domain.Hyperliquid, []domain.OrderRecord{open}); err != nil {
		t.Fatal(err)
	}
	filled := open
	filled.Status, filled.ExecutedQty, filled.AvgPrice, filled.UpdatedMS = "FILLED", "0.010", "60000.00", 200
	if err := s.SaveHistoryOrders(ctx, uid, domain.Hyperliquid, []domain.OrderRecord{filled}); err != nil {
		t.Fatal(err)
	}
	stale := open
	if err := s.SaveHistoryOrders(ctx, uid, domain.Hyperliquid, []domain.OrderRecord{stale}); err != nil {
		t.Fatal(err)
	}
	rows, err := s.HistoryOrders(ctx, uid, domain.Hyperliquid, "", 0, 1000, HistoryCursor{}, 10)
	if err != nil || len(rows) != 1 {
		t.Fatalf("%v %v", rows, err)
	}
	if rows[0].Status != "FILLED" || rows[0].ExecutedQty != "0.010" || rows[0].Price != "60000.00" {
		t.Errorf("final order became %+v", rows[0])
	}
}

// An order still open is not in the history, and the stream's ending puts it
// there.
func TestAnOpenOrderJoinsTheHistoryWhenItEnds(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	o := domain.OrderRecord{Kind: domain.OrderKindPlain, ID: "5", Symbol: "DOGEUSDT",
		Side: domain.Sell, Type: "LIMIT", Status: "NEW", CreatedMS: 100}
	if err := s.SaveHistoryOrders(ctx, uid, domain.Hyperliquid, []domain.OrderRecord{o}); err != nil {
		t.Fatal(err)
	}
	rows, _ := s.HistoryOrders(ctx, uid, domain.Hyperliquid, "", 0, 1000, HistoryCursor{}, 10)
	if len(rows) != 0 {
		t.Errorf("an open order is in the history: %+v", rows)
	}
	open, _ := s.OpenHistoryOrders(ctx, uid, domain.Hyperliquid)
	if len(open) != 1 || open[0].ID != "5" || open[0].CreatedMS != 100 {
		t.Errorf("open orders: %+v", open)
	}
	if err := s.SettleHistoryOrder(ctx, uid, domain.Hyperliquid, "DOGEUSDT", "5", "CANCELED", 300); err != nil {
		t.Fatal(err)
	}
	rows, _ = s.HistoryOrders(ctx, uid, domain.Hyperliquid, "", 0, 1000, HistoryCursor{}, 10)
	if len(rows) != 1 || rows[0].Status != "CANCELED" || rows[0].UpdatedMS != 300 {
		t.Errorf("after the stream's ending: %+v", rows)
	}
}

// Pages meet without a gap or a repeat, rows sharing a millisecond included.
func TestHistoryPagesMeetExactly(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	var in []domain.TradeRecord
	for i := 0; i < 25; i++ {
		in = append(in, domain.TradeRecord{ID: string(rune('a' + i)), Symbol: "BTCUSDT",
			Side: domain.Buy, Price: "1", Qty: "1", AtMS: int64(1000 + i/4)})
	}
	if err := s.SaveHistoryTrades(ctx, uid, domain.Hyperliquid, in); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	after := HistoryCursor{}
	for pages := 0; pages < 10; pages++ {
		rows, err := s.HistoryTrades(ctx, uid, domain.Hyperliquid, "", 0, 5000, after, 7)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) == 0 {
			break
		}
		for _, r := range rows {
			if seen[r.ID] {
				t.Fatalf("row %s on two pages", r.ID)
			}
			seen[r.ID] = true
		}
		last := rows[len(rows)-1]
		after = HistoryCursor{AtMS: last.AtMS, Symbol: last.Symbol, ID: last.ID}
	}
	if len(seen) != len(in) {
		t.Errorf("paged through %d of %d", len(seen), len(in))
	}
}

// The markets on file include this terminal's own ledger.
func TestHistoryMarketsIncludeTheLedger(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	if err := s.NoteHistorySymbols(ctx, uid, domain.Hyperliquid, []domain.Symbol{"XRPUSDT"}, time.Now().UnixMilli()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.ExecContext(ctx,
		`INSERT INTO orders (user_id, venue, symbol, client_order_id, side, type, qty, status)
		 VALUES ($1, 'hyperliquid', 'ADAUSDT', 'c1', 'buy', 'market', 1, 'filled')`, uid); err != nil {
		t.Fatal(err)
	}
	syms, err := s.HistorySymbols(ctx, uid, domain.Hyperliquid)
	if err != nil {
		t.Fatal(err)
	}
	if len(syms) != 2 || syms[0] != "ADAUSDT" || syms[1] != "XRPUSDT" {
		t.Errorf("markets %v", syms)
	}
}

// A fill's position before it is kept, and a fill archived before there was a
// column for it gets it when its span is read again; one already on file is
// never overwritten.
func TestAStartPositionIsKeptAndFilledInOnce(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	v := domain.Hyperliquid
	old := domain.TradeRecord{ID: "1", OrderID: "9", Symbol: "BTCUSDC", Side: domain.Buy,
		Price: "100", Qty: "1", Commission: "0.1", RealizedPnL: "0", AtMS: 1000, Dir: "Open Long"}
	if err := s.SaveHistoryTrades(ctx, uid, v, []domain.TradeRecord{old}); err != nil {
		t.Fatal(err)
	}
	got, err := s.PositionTrades(ctx, uid, v, 5000)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].StartPosition != "" {
		t.Fatalf("before: %+v", got)
	}

	again := old
	again.StartPosition = "0.5"
	if err := s.SaveHistoryTrades(ctx, uid, v, []domain.TradeRecord{again}); err != nil {
		t.Fatal(err)
	}
	wrong := old
	wrong.StartPosition = "7"
	if err := s.SaveHistoryTrades(ctx, uid, v, []domain.TradeRecord{wrong}); err != nil {
		t.Fatal(err)
	}
	got, err = s.PositionTrades(ctx, uid, v, 5000)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].StartPosition != "0.5" || got[0].Dir != "" && got[0].Dir != "Open Long" {
		t.Fatalf("after: %+v", got)
	}
}

// The trades come back oldest first, and two in the same millisecond in the
// venue's own order, which is by id as a number rather than as text.
func TestPositionTradesAreOldestFirst(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	v := domain.Hyperliquid
	mk := func(id string, at int64) domain.TradeRecord {
		return domain.TradeRecord{ID: id, OrderID: "9", Symbol: "ETHUSDC", Side: domain.Sell,
			Price: "3000", Qty: "1", AtMS: at, StartPosition: "0"}
	}
	if err := s.SaveHistoryTrades(ctx, uid, v, []domain.TradeRecord{mk("10", 2000), mk("9", 2000), mk("50", 1000), mk("60", 9000)}); err != nil {
		t.Fatal(err)
	}
	got, err := s.PositionTrades(ctx, uid, v, 5000)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, r := range got {
		ids = append(ids, r.ID)
	}
	if strings.Join(ids, ",") != "50,9,10" {
		t.Fatalf("order %v, want 50,9,10", ids)
	}
}

// Funding is stored once per market per moment, exactly as the venue wrote it.
func TestFundingIsStoredOnceDigitForDigit(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	v := domain.Hyperliquid
	rows := []domain.FundingPayment{
		{Symbol: "BTCUSDC", AtMS: 3600000, Amount: "-0.000141"},
		{Symbol: "ETHUSDC", AtMS: 3600000, Amount: "0.00002"},
	}
	for range 2 {
		if err := s.SaveHistoryFunding(ctx, uid, v, rows); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.HistoryFunding(ctx, uid, v, 0, 7200000)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Amount != "-0.000141" || got[1].Amount != "0.00002" {
		t.Fatalf("got %+v", got)
	}
}

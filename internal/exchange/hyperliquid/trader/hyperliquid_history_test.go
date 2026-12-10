package trader

import (
	"context"
	"encoding/json"
	"math/big"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// History from captured answers, a child vault of HLP again: one filled
// order with its fills, three that ended otherwise, and some funding.
type hlHistoryFixture struct {
	orders  []hlHistoricalOrder
	fills   []hyperliquid.Fill
	funding []map[string]any
}

func loadHLHistory(t *testing.T, f *fakeHL) hlHistoryFixture {
	t.Helper()
	var fx hlHistoryFixture
	for _, c := range []struct {
		name string
		out  any
	}{
		{"hyperliquid__historicalOrders.json", &fx.orders},
		{"hyperliquid__userFillsByTime.json", &fx.fills},
		{"hyperliquid__userFunding.json", &fx.funding},
	} {
		raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", c.name))
		if err != nil {
			t.Skipf("%s not captured: %v", c.name, err)
		}
		if err := json.Unmarshal(raw, c.out); err != nil {
			t.Fatal(err)
		}
	}
	f.onInfo = func(req map[string]any) (any, bool) {
		switch req["type"] {
		case "historicalOrders":
			return fx.orders, true
		case "userFillsByTime":
			return fx.fills, true
		case "userFunding":
			return fx.funding, true
		case "orderStatus":
			for _, o := range fx.orders {
				if float64(o.Order.Oid) == req["oid"] {
					return map[string]any{"status": "order", "order": o}, true
				}
			}
			return map[string]any{"status": "unknownOid"}, true
		}
		return nil, false
	}
	return fx
}

func countInfo(f *fakeHL, typ string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.info {
		if r["type"] == typ {
			n++
		}
	}
	return n
}

// The markets come from the fills and from funding, which is paid on a
// position that never traded in the range.
func TestHyperliquidHistoryFindsItsMarkets(t *testing.T) {
	f := newFakeHL(t)
	fx := loadHLHistory(t, f)
	tr := newHLTrader(t)

	syms, err := tr.IncomeSymbols(context.Background(), 0, 1<<62)
	if err != nil {
		t.Fatal(err)
	}
	have := map[domain.Symbol]bool{}
	for _, s := range syms {
		have[s] = true
	}
	for _, fl := range fx.fills {
		if !have[hyperliquid.SymbolOf(fl.Coin)] {
			t.Errorf("%s traded and is missing", fl.Coin)
		}
	}
	for _, fu := range fx.funding {
		coin := fu["delta"].(map[string]any)["coin"].(string)
		if !have[hyperliquid.SymbolOf(coin)] {
			t.Errorf("%s paid funding and is missing", coin)
		}
	}
}

// A trade's figures are the venue's strings, and its quote amount is their
// exact product.
func TestHyperliquidTradeRecordsAreExact(t *testing.T) {
	f := newFakeHL(t)
	fx := loadHLHistory(t, f)
	tr := newHLTrader(t)
	ctx := context.Background()

	want := fx.fills[0]
	sym := hyperliquid.SymbolOf(want.Coin)
	rows, err := tr.TradeHistory(ctx, sym, 0, 1<<62)
	if err != nil {
		t.Fatal(err)
	}
	var got *domain.TradeRecord
	for i := range rows {
		if rows[i].OrderID != "" && rows[i].Price == want.Px && rows[i].Qty == want.Sz {
			got = &rows[i]
		}
	}
	if got == nil {
		t.Fatalf("the fill is missing from %d rows", len(rows))
	}
	px, _ := new(big.Rat).SetString(want.Px)
	sz, _ := new(big.Rat).SetString(want.Sz)
	if q, _ := new(big.Rat).SetString(got.QuoteQty); q.Cmp(new(big.Rat).Mul(px, sz)) != 0 {
		t.Errorf("quote %s is not %s times %s exactly", got.QuoteQty, want.Px, want.Sz)
	}
	if got.Maker == want.Crossed {
		t.Errorf("maker %v on a fill crossed %v", got.Maker, want.Crossed)
	}
	if got.CommissionAsset != "USDC" || got.RealizedPnL != want.ClosedPnl {
		t.Errorf("trade %+v", *got)
	}

	// A second market in the same pass is answered from the same read.
	for _, fl := range fx.fills {
		if _, err := tr.TradeHistory(ctx, hyperliquid.SymbolOf(fl.Coin), 0, 1<<62); err != nil {
			t.Fatal(err)
		}
	}
	if n := countInfo(f, "userFillsByTime"); n != 1 {
		t.Errorf("%d fill reads for one pass, want 1", n)
	}
}

// A pass the way the account makes one: the markets, then each market's
// trades and orders, all up to the moment the pass began. The order reads used
// to ask for fills up to the clock rather than up to the pass, which no cached
// read can cover, so every market read the whole account's fills again and a
// pass over thirty markets spent thirty times the IP's weight on one answer.
func TestHyperliquidPassReadsFillsOnce(t *testing.T) {
	f := newFakeHL(t)
	fx := loadHLHistory(t, f)
	tr := newHLTrader(t)
	ctx := context.Background()

	now := time.Now().UnixMilli()
	syms, err := tr.IncomeSymbols(ctx, 0, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(syms) < 2 || len(fx.fills) == 0 {
		t.Skip("the capture has too few markets to show a pass")
	}
	for _, sym := range syms {
		time.Sleep(2 * time.Millisecond)
		if _, err := tr.TradeHistory(ctx, sym, 0, now); err != nil {
			t.Fatal(err)
		}
		if _, err := tr.OrderHistory(ctx, sym, 0, now); err != nil {
			t.Fatal(err)
		}
	}
	// One for the markets, and at most one more so the order reads see every
	// fill up to the order list they were read beside.
	if n := countInfo(f, "userFillsByTime"); n > 2 {
		t.Errorf("%d fill reads for one pass over %d markets, want at most 2", n, len(syms))
	}
}

// An order's average price and quote amount come from its own fills, and its
// executed size from what is left of it.
func TestHyperliquidOrderRecordsFromTheirFills(t *testing.T) {
	f := newFakeHL(t)
	fx := loadHLHistory(t, f)
	tr := newHLTrader(t)

	filled := fx.orders[0]
	if filled.Status != "filled" {
		t.Fatalf("fixture's first order is %s, want the filled one", filled.Status)
	}
	sym := hyperliquid.SymbolOf(filled.Order.Coin)
	rows, err := tr.OrderHistory(context.Background(), sym, 0, 1<<62)
	if err != nil {
		t.Fatal(err)
	}
	var got *domain.OrderRecord
	for i := range rows {
		if rows[i].ID == jsonNum(filled.Order.Oid) {
			got = &rows[i]
		}
	}
	if got == nil {
		t.Fatalf("the filled order is missing from %d rows", len(rows))
	}
	qty, quote := new(big.Rat), new(big.Rat)
	for _, fl := range fx.fills {
		if fl.Oid != filled.Order.Oid {
			continue
		}
		px, _ := new(big.Rat).SetString(fl.Px)
		sz, _ := new(big.Rat).SetString(fl.Sz)
		qty.Add(qty, sz)
		quote.Add(quote, new(big.Rat).Mul(px, sz))
	}
	if q, _ := new(big.Rat).SetString(got.CumQuote); q.Cmp(quote) != 0 {
		t.Errorf("cum quote %s, want %s", got.CumQuote, quote.FloatString(10))
	}
	avg, _ := new(big.Rat).SetString(got.AvgPrice)
	if d := new(big.Rat).Sub(avg, new(big.Rat).Quo(quote, qty)); d.Abs(d).Cmp(big.NewRat(1, 100_000_000)) > 0 {
		t.Errorf("avg %s, want %s", got.AvgPrice, new(big.Rat).Quo(quote, qty).FloatString(10))
	}
	if !got.Final() || got.Kind != domain.OrderKindPlain || got.Type == "" {
		t.Errorf("order %+v", *got)
	}
}

// Every way Hyperliquid has of ending an order is final; resting is not.
func TestHyperliquidStatusesThatEndAnOrder(t *testing.T) {
	for status, final := range map[string]bool{
		"filled": true, "canceled": true, "rejected": true, "triggered": true,
		"marginCanceled": true, "reduceOnlyCanceled": true, "iocCancelRejected": true,
		"open": false,
	} {
		if got := (domain.OrderRecord{Status: status}).Final(); got != final {
			t.Errorf("%s: final %v, want %v", status, got, final)
		}
	}
}

// An order the venue has never heard of is not found, rather than an error.
func TestHyperliquidOrderRecordByID(t *testing.T) {
	f := newFakeHL(t)
	fx := loadHLHistory(t, f)
	tr := newHLTrader(t)
	ctx := context.Background()

	o := fx.orders[1]
	got, found, err := tr.OrderRecordByID(ctx, domain.OrderKindPlain, hyperliquid.SymbolOf(o.Order.Coin), jsonNum(o.Order.Oid))
	if err != nil || !found || got.Status != o.Status {
		t.Errorf("known order: %+v %v %v", got, found, err)
	}
	if _, found, err := tr.OrderRecordByID(ctx, domain.OrderKindPlain, "BTCUSDC", "1"); err != nil || found {
		t.Errorf("unknown order: found %v err %v", found, err)
	}
}

func jsonNum(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

// The order list is read once a pass and answers every market in it, but not
// a later pass: one that asks up to a moment after the list was read gets a
// fresh list. Answered from the old one, a round trip placed in between was
// missing from the archive, which still recorded the market complete to the
// later moment and so never asked again.
func TestHyperliquidOrderListIsNotOlderThanTheRangeAsked(t *testing.T) {
	f := newFakeHL(t)
	loadHLHistory(t, f)
	tr := newHLTrader(t)
	ctx := context.Background()

	first := time.Now().UnixMilli()
	time.Sleep(2 * time.Millisecond)
	for _, sym := range []domain.Symbol{"BTCUSDC", "ETHUSDC"} {
		if _, err := tr.OrderHistory(ctx, sym, 0, first); err != nil {
			t.Fatal(err)
		}
	}
	if n := countInfo(f, "historicalOrders"); n != 1 {
		t.Fatalf("%d order list reads for one pass, want 1", n)
	}

	time.Sleep(2 * time.Millisecond)
	later := time.Now().UnixMilli()
	if _, err := tr.OrderHistory(ctx, "BTCUSDC", 0, later); err != nil {
		t.Fatal(err)
	}
	if n := countInfo(f, "historicalOrders"); n != 2 {
		t.Errorf("%d order list reads, want a fresh one for a range ending after the list was read", n)
	}
}

// Hyperliquid states what every fill did to the position, and its words are
// the ones Trade History shows, kept as they came.
func TestHyperliquidTradeRecordsKeepTheVenuesDirection(t *testing.T) {
	f := newFakeHL(t)
	fx := loadHLHistory(t, f)
	tr := newHLTrader(t)

	byID := map[string]string{}
	for _, fl := range fx.fills {
		byID[strconv.FormatInt(fl.Tid, 10)] = fl.Dir
	}
	seen := 0
	for _, sym := range []domain.Symbol{hyperliquid.SymbolOf(fx.fills[0].Coin)} {
		rows, err := tr.TradeHistory(context.Background(), sym, 0, 1<<62)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rows {
			want, ok := byID[r.ID]
			if !ok {
				continue
			}
			seen++
			if want == "" || r.Dir != want {
				t.Errorf("fill %s direction %q, want the venue's %q", r.ID, r.Dir, want)
			}
		}
	}
	if seen == 0 {
		t.Fatal("no fill of the capture came back")
	}
}

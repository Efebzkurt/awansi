package trader

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Account reads from captured answers. Hyperliquid's account data is public by
// address, and these are a child vault of the venue's own HLP, trimmed.
func capturedAccount(t *testing.T, f *fakeHL) {
	t.Helper()
	read := func(name string) any {
		raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", name))
		if err != nil {
			t.Skipf("%s not captured: %v", name, err)
		}
		var v any
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	state := read("hyperliquid__clearinghouseState.json")
	orders := read("hyperliquid__frontendOpenOrders.json")
	f.onInfo = func(req map[string]any) (any, bool) {
		switch req["type"] {
		case "clearinghouseState":
			return state, true
		case "frontendOpenOrders":
			return orders, true
		case "spotClearinghouseState":
			return map[string]any{"balances": []any{}}, true
		case "userAbstraction":
			return "default", true
		}
		return nil, false
	}
}

func near(a, b float64) bool { return math.Abs(a-b) <= 1e-6*math.Max(1, math.Abs(b)) }

// Equity is the account value and what is free is the margin not in use, in
// USDC, the asset every Hyperliquid market settles in.
//
// Free is not the withdrawable figure, which is lower: profit not yet realised
// cannot be withdrawn but can carry a new position, and free is what bounds
// the next order.
func TestHyperliquidBalanceIsTheAccountValue(t *testing.T) {
	f := newFakeHL(t)
	capturedAccount(t, f)
	tr := newHLTrader(t)

	bal, err := tr.Balance(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if bal.Asset != "USDC" {
		t.Errorf("headline asset %q, want USDC", bal.Asset)
	}
	if !near(bal.Equity, 3141173.9144870001) {
		t.Errorf("equity %v, want the account value 3141173.91", bal.Equity)
	}
	if want := 3141173.9144870001 - 217230.650088; !bal.FreeKnown || !near(bal.Free, want) {
		t.Errorf("free %v (known %v), want the account value less the margin in use, %v", bal.Free, bal.FreeKnown, want)
	}
}

// A position reads its side from the sign of its size and its mark from its
// value, which is the only place Hyperliquid states it.
func TestHyperliquidPositionsFromTheCapture(t *testing.T) {
	f := newFakeHL(t)
	capturedAccount(t, f)
	tr := newHLTrader(t)

	positions, err := tr.Positions(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(positions) == 0 {
		t.Fatal("no positions read")
	}
	var btc *domain.Position
	for i := range positions {
		if positions[i].Symbol == "BTCUSDC" {
			btc = &positions[i]
		}
	}
	if btc == nil {
		t.Fatalf("BTC missing from %d positions", len(positions))
	}
	if btc.Side != domain.Buy || !near(btc.Qty, 0.61428) || !near(btc.Entry, 83840.5) {
		t.Errorf("BTC %+v: want a 0.61428 long from 83840.5", *btc)
	}
	if !near(btc.Mark, 51333.598188/0.61428) {
		t.Errorf("mark %v, want the position value over the size", btc.Mark)
	}
	if btc.Leverage != 20 || btc.MarginMode != domain.MarginCross {
		t.Errorf("leverage %d mode %q, want 20x cross", btc.Leverage, btc.MarginMode)
	}
	if !near(btc.UnrealizedPnL, -167.987821) {
		t.Errorf("pnl %v", btc.UnrealizedPnL)
	}
	for _, p := range positions {
		if p.Side == domain.Sell && p.Qty <= 0 {
			t.Errorf("a short with no size: %+v", p)
		}
	}
}

// Open orders come from the one listing, with their venue ids and sides.
func TestHyperliquidOpenOrdersFromTheCapture(t *testing.T) {
	f := newFakeHL(t)
	capturedAccount(t, f)
	tr := newHLTrader(t)

	open, err := tr.OpenOrders(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(open) != 3 {
		t.Fatalf("%d open orders, want the 3 captured", len(open))
	}
	var o domain.Order
	for _, x := range open {
		if x.VenueOrderID == "561867550544" {
			o = x
		}
	}
	if o.VenueOrderID != "561867550544" || o.Side != domain.Sell || o.Type != domain.Limit ||
		o.Status != domain.StatusOpen || o.Purpose != domain.PurposeEntry {
		t.Errorf("first order %+v", o)
	}
	if !near(o.Price, 10.893) || !near(o.Qty, 15.72) {
		t.Errorf("price %v qty %v", o.Price, o.Qty)
	}
	if n := len(f.actionsOf("order")); n != 0 {
		t.Errorf("a read signed %d actions", n)
	}
	// One listing, not two: the triggers are in it.
	lists := 0
	f.mu.Lock()
	for _, r := range f.info {
		if r["type"] == "frontendOpenOrders" {
			lists++
		}
	}
	f.mu.Unlock()
	if lists != 1 {
		t.Errorf("%d listings asked for, want 1", lists)
	}
}

// The pushed list and the REST listing are two readings of the same answer,
// and the account takes whichever is fresher, so they have to agree about
// every order. The captured listing, read both ways.
func TestThePushedOrderListReadsLikeTheListing(t *testing.T) {
	f := newFakeHL(t)
	capturedAccount(t, f)
	tr := newHLTrader(t)

	listed, err := tr.OpenOrdersFor(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", "hyperliquid__frontendOpenOrders.json"))
	if err != nil {
		t.Skip(err)
	}
	var rows []hyperliquid.OpenOrder
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 || len(rows) != len(listed) {
		t.Fatalf("%d pushed, %d listed", len(rows), len(listed))
	}
	byID := map[string]domain.Order{}
	for _, o := range listed {
		byID[o.VenueOrderID] = o
	}
	for _, r := range rows {
		p := r.Domain()
		l, ok := byID[p.VenueOrderID]
		if !ok {
			t.Errorf("order %s pushed and not listed", p.VenueOrderID)
			continue
		}
		if p.ClientOrderID != l.ClientOrderID || p.Symbol != l.Symbol || p.Side != l.Side ||
			p.Type != l.Type || p.Price != l.Price || p.TriggerPrice != l.TriggerPrice ||
			p.Qty != l.Qty || p.FilledQty != l.FilledQty || p.Purpose != l.Purpose ||
			p.ReduceOnly != l.ReduceOnly || p.ClosePosition != l.ClosePosition {
			t.Errorf("order %s\npushed %+v\nlisted %+v", p.VenueOrderID, p, l)
		}
	}
}

// One account-wide read of fills answers every market in a pass.
func TestHyperliquidFillRepairReadsTheAccountOnce(t *testing.T) {
	f := newFakeHL(t)
	f.onInfo = func(req map[string]any) (any, bool) {
		switch req["type"] {
		case "userFillsByTime", "userFills":
			return []any{
				map[string]any{"coin": "BTC", "px": "83000", "sz": "0.001", "side": "B", "time": 100,
					"oid": 1, "tid": 1, "fee": "0.01", "feeToken": "USDC", "closedPnl": "0", "crossed": true,
					"dir": "Open Long", "startPosition": "0", "hash": "0x"},
				map[string]any{"coin": "ETH", "px": "1900", "sz": "0.1", "side": "A", "time": 200,
					"oid": 2, "tid": 2, "fee": "0.01", "feeToken": "USDC", "closedPnl": "0", "crossed": true,
					"dir": "Open Short", "startPosition": "0", "hash": "0x"},
			}, true
		}
		return nil, false
	}
	tr := newHLTrader(t)
	ctx := context.Background()

	btc, err := tr.MyTrades(ctx, "BTCUSDC", 50)
	if err != nil {
		t.Fatal(err)
	}
	eth, err := tr.MyTrades(ctx, "ETHUSDC", 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(btc) != 1 || btc[0].Symbol != "BTCUSDC" || len(eth) != 1 || eth[0].Symbol != "ETHUSDC" {
		t.Errorf("btc %+v eth %+v", btc, eth)
	}
	reads := 0
	f.mu.Lock()
	for _, r := range f.info {
		if r["type"] == "userFillsByTime" || r["type"] == "userFills" {
			reads++
		}
	}
	f.mu.Unlock()
	if reads != 1 {
		t.Errorf("%d fill reads for two markets, want 1", reads)
	}
}

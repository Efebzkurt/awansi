package trader

import (
	"context"
	"sync"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// An order on an xyz market goes out under xyz's asset number, not under its
// slot in xyz's list, which on the main list is a different coin.
func TestAnXYZOrderNamesItsMarketByTheOffsetNumber(t *testing.T) {
	f := newFakeHL(t)
	tr := newHLTrader(t)

	ms, err := tr.Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	in, ok := ms["XYZ:TSLAUSDC"]
	if !ok {
		t.Fatal("TSLA is not tradable")
	}
	if in.Dex != hyperliquid.XYZ || in.Base != "TSLA" || in.Class != hyperliquid.ClassStock {
		t.Errorf("TSLA instrument %+v", in)
	}

	if _, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "XYZ:TSLAUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.1, Price: 300,
	}); err != nil {
		t.Fatal(err)
	}
	o := orderOf(t, f.actionsOf("order")[0])
	if o["a"] != float64(110001) {
		t.Errorf("TSLA went out as asset %v, want 110001: %s", o["a"], dump(o))
	}
}

// The open orders of a market are asked of its own exchange, and the whole
// account's of every exchange.
func TestOpenOrdersAreAskedOfEachExchange(t *testing.T) {
	f := newFakeHL(t)
	var mu sync.Mutex
	asked := map[string]int{}
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] != "frontendOpenOrders" {
			return nil, false
		}
		d, _ := req["dex"].(string)
		mu.Lock()
		asked[d]++
		mu.Unlock()
		if d == hyperliquid.XYZ {
			return []any{map[string]any{"coin": "xyz:TSLA", "side": "B", "limitPx": "300", "sz": "0.1",
				"oid": 7, "timestamp": 1, "origSz": "0.1", "orderType": "Limit"}}, true
		}
		return []any{map[string]any{"coin": "BTC", "side": "B", "limitPx": "50000", "sz": "0.001",
			"oid": 8, "timestamp": 1, "origSz": "0.001", "orderType": "Limit"}}, true
	}
	tr := newHLTrader(t)
	if err := tr.Warm(context.Background()); err != nil {
		t.Fatal(err)
	}

	all, err := tr.OpenOrdersFor(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 2 {
		t.Errorf("the account's open orders %+v, want BTC's and TSLA's", all)
	}
	one, err := tr.OpenOrdersFor(context.Background(), "XYZ:TSLAUSDC")
	if err != nil {
		t.Fatal(err)
	}
	if len(one) != 1 || one[0].Symbol != "XYZ:TSLAUSDC" {
		t.Errorf("TSLA's open orders %+v", one)
	}
	mu.Lock()
	defer mu.Unlock()
	if asked[""] != 1 || asked[hyperliquid.XYZ] != 2 {
		t.Errorf("asked %v, want main once and xyz twice", asked)
	}
}

// The account's open orders are every exchange's, each listed apart: xyz's
// orders are not on the main list, and an account read without them settled
// its xyz orders as ended.
func TestOpenOrdersAreReadFromEveryExchange(t *testing.T) {
	f := newFakeHL(t)
	var mu sync.Mutex
	asked := map[string]int{}
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] != "frontendOpenOrders" {
			return nil, false
		}
		dex, _ := req["dex"].(string)
		mu.Lock()
		asked[dex]++
		mu.Unlock()
		coin := "BTC"
		if dex == hyperliquid.XYZ {
			coin = "xyz:TSLA"
		}
		return []any{map[string]any{"coin": coin, "side": "B", "limitPx": "100", "sz": "1", "oid": len(dex) + 1,
			"timestamp": 1, "isTrigger": false, "triggerPx": "0", "orderType": "Limit", "origSz": "1"}}, true
	}
	tr := newHLTrader(t)
	if err := tr.Warm(context.Background()); err != nil {
		t.Fatal(err)
	}
	open, err := tr.AccountOpenOrders(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if asked[""] != 1 || asked[hyperliquid.XYZ] != 1 || len(open) != 2 {
		t.Errorf("asked %v, open %+v; want each exchange listed once and both orders", asked, open)
	}
}

// HOOD on xyz refuses cross margin. A leverage change there goes out as
// isolated even when this process last remembered the market as cross, which
// the venue would refuse.
func TestLeverageOnAnIsolatedOnlyMarketIsSentIsolated(t *testing.T) {
	f := newFakeHL(t)
	f.onAction = func(map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "default"}}
	}
	tr := newHLTrader(t)
	if err := tr.Warm(context.Background()); err != nil {
		t.Fatal(err)
	}
	sym := domain.Symbol("XYZ:HOODUSDC")
	tr.mu.Lock()
	tr.marginType[sym], tr.leverage[sym] = domain.MarginCross, 5
	tr.mu.Unlock()
	if err := tr.hlSetLeverage(context.Background(), sym, 3); err != nil {
		t.Fatal(err)
	}
	acts := f.actionsOf("updateLeverage")
	if len(acts) != 1 || acts[0]["isCross"] != false {
		t.Errorf("updateLeverage %s, want isolated", dump(acts))
	}
}

// Asking for cross on an isolated-only market is refused here, in words.
func TestCrossIsRefusedOnAnIsolatedOnlyMarket(t *testing.T) {
	f := newFakeHL(t)
	tr := newHLTrader(t)
	err := tr.hlUpdateLeverage(context.Background(), "XYZ:HOODUSDC", domain.MarginCross, 3)
	if err == nil || len(f.actionsOf("updateLeverage")) != 0 {
		t.Fatalf("cross on HOOD was sent: %v", err)
	}
}

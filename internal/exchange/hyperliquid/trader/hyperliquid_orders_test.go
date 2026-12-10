package trader

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

const testCoid = "0123456789abcdef0123456789abcdef"

// orderOf is the one order inside a signed order action.
func orderOf(t *testing.T, a map[string]any) map[string]any {
	t.Helper()
	list, _ := a["orders"].([]any)
	if len(list) != 1 {
		t.Fatalf("an order action with %d orders: %s", len(list), dump(a))
	}
	return list[0].(map[string]any)
}

func withBook(f *fakeHL, bid, ask string) {
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] != "l2Book" {
			return nil, false
		}
		return map[string]any{"coin": req["coin"], "time": 1, "levels": []any{
			[]any{map[string]any{"px": bid, "sz": "1", "n": 1}},
			[]any{map[string]any{"px": ask, "sz": "1", "n": 1}},
		}}, true
	}
}

// A resting limit goes out with the client id in Hyperliquid's shape, comes
// back open, and the id comes home without its prefix.
func TestHyperliquidLimitCarriesTheClientIDBothWays(t *testing.T) {
	f := newFakeHL(t)
	tr := newHLTrader(t)

	entry, legs, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.001, Price: 50000.4,
		ClientOrderID: testCoid,
	})
	if err != nil {
		t.Fatal(err)
	}
	o := orderOf(t, f.actionsOf("order")[0])
	if o["c"] != "0x"+testCoid {
		t.Errorf("cloid on the wire %v, want 0x%s", o["c"], testCoid)
	}
	if o["b"] != true || o["a"] != float64(0) || o["r"] != false {
		t.Errorf("order %s: want a buy of asset 0, not reduce-only", dump(o))
	}
	if o["p"] != "50000" {
		t.Errorf("price %v, want 50000: five significant figures", o["p"])
	}
	if entry.Status != domain.StatusOpen {
		t.Errorf("a resting answer read as %q", entry.Status)
	}
	if entry.VenueOrderID == "" || entry.ClientOrderID != testCoid {
		t.Errorf("entry ids venue %q client %q", entry.VenueOrderID, entry.ClientOrderID)
	}
	if len(legs) != 0 {
		t.Errorf("%d legs on an entry with no bracket", len(legs))
	}
}

// A market order is a limit priced to cross, against the touch read for it,
// five percent through.
func TestHyperliquidMarketCrossesFromTheTouch(t *testing.T) {
	f := newFakeHL(t)
	withBook(f, "83000", "83010")
	tr := newHLTrader(t)

	if _, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Market, Qty: 0.001, ClientOrderID: testCoid,
	}); err != nil {
		t.Fatal(err)
	}
	o := orderOf(t, f.actionsOf("order")[0])
	if o["p"] != "87161" { // 83010 * 1.05, at five figures
		t.Errorf("market limit %v, want the ask moved five percent against the buyer", o["p"])
	}
	tif := o["t"].(map[string]any)["limit"].(map[string]any)["tif"]
	if tif != "Ioc" {
		t.Errorf("time in force %v, want Ioc: a market order must not rest", tif)
	}

	// A sell crosses down from the bid.
	if _, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Sell, Type: domain.Market, Qty: 0.001, ClientOrderID: testCoid,
	}); err != nil {
		t.Fatal(err)
	}
	if o := orderOf(t, f.actionsOf("order")[1]); o["p"] != "78850" { // 83000 * 0.95
		t.Errorf("sell market limit %v, want the bid moved five percent down", o["p"])
	}
}

// A stop entry is a trigger order that does not reduce, and it is read back as
// the entry it is, not as somebody's stop loss.
func TestHyperliquidStopEntryIsAnEntry(t *testing.T) {
	f := newFakeHL(t)
	f.onAction = func(a map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
			"data": map[string]any{"statuses": []any{"waitingForTrigger"}}}}
	}
	tr := newHLTrader(t)

	entry, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Stop, Qty: 0.001,
		TriggerPrice: 90000, ClientOrderID: testCoid,
	})
	if err != nil {
		t.Fatal(err)
	}
	o := orderOf(t, f.actionsOf("order")[0])
	trig, _ := o["t"].(map[string]any)["trigger"].(map[string]any)
	if trig == nil || trig["triggerPx"] != "90000" || trig["isMarket"] != true || trig["tpsl"] != "sl" {
		t.Errorf("trigger %s, want a market sl trigger at 90000", dump(o["t"]))
	}
	if o["r"] != false || o["b"] != true {
		t.Errorf("stop entry %s: want a buy that does not reduce", dump(o))
	}
	if entry.Status != domain.StatusOpen {
		t.Errorf("an accepted trigger read as %q", entry.Status)
	}
	if entry.ClientOrderID != testCoid {
		t.Errorf("a trigger answered with no id lost its client id: %q", entry.ClientOrderID)
	}
}

// Protection on a position is one position TP/SL per level: sized zero, which
// is all of it, reduce-only, on the side that closes, each with an id of its
// own because the venue answers without one.
func TestHyperliquidProtectionClosesTheWholePosition(t *testing.T) {
	f := newFakeHL(t)
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] == "frontendOpenOrders" {
			return []any{}, true
		}
		return nil, false
	}
	f.onAction = func(a map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
			"data": map[string]any{"statuses": []any{"waitingForTrigger"}}}}
	}
	tr := newHLTrader(t)

	legs, err := tr.Protect(context.Background(), domain.Protection{
		Symbol: "BTCUSDC", Side: domain.Buy, Qty: 0.002, TakeProfit: 95000, StopLoss: 80000,
	})
	if err != nil {
		t.Fatal(err)
	}
	actions := f.actionsOf("order")
	if len(actions) != 2 || len(legs) != 2 {
		t.Fatalf("%d actions and %d legs, want one of each per level", len(actions), len(legs))
	}
	ids := map[string]bool{}
	for i, a := range actions {
		if a["grouping"] != "positionTpsl" {
			t.Errorf("leg %d grouping %v, want positionTpsl", i, a["grouping"])
		}
		o := orderOf(t, a)
		if o["s"] != "0" || o["r"] != true || o["b"] != false {
			t.Errorf("leg %d %s: want a reduce-only sell of size 0, the whole long", i, dump(o))
		}
		trig, _ := o["t"].(map[string]any)["trigger"].(map[string]any)
		if trig == nil || trig["isMarket"] != true {
			t.Errorf("leg %d trigger %s, want at market", i, dump(o["t"]))
		}
		c, _ := o["c"].(string)
		if len(c) != 34 || ids[c] {
			t.Errorf("leg %d client id %q: each leg needs one of its own", i, c)
		}
		ids[c] = true
	}
	want := map[domain.OrderPurpose]string{domain.PurposeTP: "tp", domain.PurposeSL: "sl"}
	for i, l := range legs {
		trig := orderOf(t, actions[i])["t"].(map[string]any)["trigger"].(map[string]any)
		if trig["tpsl"] != want[l.Purpose] {
			t.Errorf("leg %d is %s on the wire and %s here", i, trig["tpsl"], l.Purpose)
		}
		if l.Status != domain.StatusOpen || l.ClientOrderID == "" || len(l.ClientOrderID) != 32 {
			t.Errorf("leg %d read back as %+v", i, l)
		}
	}
}

// A market entry with a bracket sends the entry, then a position TP/SL per
// level, and never anything else.
func TestHyperliquidBracketFollowsTheFill(t *testing.T) {
	f := newFakeHL(t)
	withBook(f, "83000", "83010")
	n := 0
	f.onAction = func(a map[string]any) any {
		n++
		status := any(map[string]any{"filled": map[string]any{"oid": 500 + n, "totalSz": "0.001", "avgPx": "83011"}})
		if a["grouping"] == "positionTpsl" {
			status = "waitingForTrigger"
		}
		return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
			"data": map[string]any{"statuses": []any{status}}}}
	}
	tr := newHLTrader(t)

	entry, legs, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Sell, Type: domain.Market, Qty: 0.001,
		ClientOrderID: testCoid, TakeProfit: 70000, StopLoss: 90000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if entry.Status != domain.StatusFilled || entry.FilledQty != 0.001 || entry.AvgPrice != 83011 {
		t.Errorf("filled entry read as %+v", entry)
	}
	actions := f.actionsOf("order")
	if len(actions) != 3 || len(legs) != 2 {
		t.Fatalf("%d actions, %d legs: want the entry and two legs", len(actions), len(legs))
	}
	if g := actions[0]["grouping"]; g != "na" {
		t.Errorf("the entry went out grouped %v: a bracket rides with it only on venues that hold one", g)
	}
	for i, a := range actions[1:] {
		o := orderOf(t, a)
		if a["grouping"] != "positionTpsl" || o["b"] != true || o["r"] != true {
			t.Errorf("leg %d %s: want a reduce-only buy closing the short", i, dump(a))
		}
	}
	for _, l := range legs {
		if l.Status == domain.StatusRejected {
			t.Errorf("a leg was rejected: %s", l.RejectReason)
		}
	}
}

// Two actions from one signer never share a millisecond.
func TestHyperliquidSignedActionsTakeDistinctNonces(t *testing.T) {
	f := newFakeHL(t)
	tr := newHLTrader(t)
	done := make(chan error, 8)
	for i := 0; i < 8; i++ {
		go func(i int) {
			_, _, err := tr.Place(context.Background(), domain.PlaceOrder{
				Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.001, Price: 50000,
				ClientOrderID: fmt.Sprintf("%032x", i+1),
			})
			done <- err
		}(i)
	}
	for i := 0; i < 8; i++ {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.nonces) != 8 {
		t.Fatalf("%d nonces seen, want 8", len(f.nonces))
	}
	seen := map[float64]bool{}
	for _, n := range f.nonces {
		if seen[n] {
			t.Errorf("nonce %v used twice", n)
		}
		seen[n] = true
	}
}

// Hyperliquid's modify replaces the whole order, so the amendment carries all
// of it: the client id the ledger follows, the reduce-only flag, and what is
// left of a part filled order rather than what it started as.
func TestHyperliquidAmendSendsTheWholeOrder(t *testing.T) {
	f := newFakeHL(t)
	withBook(f, "98000", "98010")
	f.onAction = func(a map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "batchModify",
			"data": map[string]any{"statuses": []any{map[string]any{"resting": map[string]any{"oid": 9002}}}}}}
	}
	tr := newHLTrader(t)

	out, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "9001", Side: domain.Sell, Type: domain.Limit,
		Price: 99000, Qty: 0.003, Filled: 0.001,
		ClientOrderID: testCoid, ReduceOnly: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	mods := f.actionsOf("batchModify")
	if len(mods) != 1 {
		t.Fatalf("%d modify actions, want 1", len(mods))
	}
	list, _ := mods[0]["modifies"].([]any)
	if len(list) != 1 {
		t.Fatalf("modifies %s", dump(mods[0]))
	}
	m := list[0].(map[string]any)
	o := m["order"].(map[string]any)
	if m["oid"] != float64(9001) {
		t.Errorf("modified oid %v, want 9001", m["oid"])
	}
	if o["c"] != "0x"+testCoid || o["r"] != true || o["b"] != false {
		t.Errorf("order %s: want the client id, reduce-only, a sell", dump(o))
	}
	if o["s"] != "0.002" || o["p"] != "99000" {
		t.Errorf("size %v price %v: want the 0.002 left of 0.003 at 99000", o["s"], o["p"])
	}
	// The same time in force the order was placed with. Dragging a limit on
	// the live venue sent it back as Alo, post-only, which the venue refuses
	// whenever the new price would cross.
	if tif := o["t"].(map[string]any)["limit"].(map[string]any)["tif"]; tif != "Gtc" {
		t.Errorf("time in force %v on an amended limit, want Gtc", tif)
	}
	// The venue answered with a new id; the client id is what the ledger and
	// the browser follow the order by across that. Left off, the browser held
	// the order twice, once under each id, and a cancel took only one of them:
	// the other stayed on the chart until a reload.
	if out.VenueOrderID != "9002" || out.ClientOrderID != testCoid {
		t.Errorf("amended order read back as %+v", out)
	}
}

// A stop entry on Hyperliquid is withdrawn and placed again rather than
// modified, the path that has been driven against a real account.
func TestHyperliquidStopsAreReseatedNotModified(t *testing.T) {
	f := newFakeHL(t)
	tr := newHLTrader(t)
	_, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "1", Side: domain.Buy,
		Type: domain.Stop, TriggerPrice: 80_000,
	})
	if err == nil {
		t.Error("a stop entry was amended in place")
	}
	if n := len(f.actionsOf("batchModify")); n != 0 {
		t.Errorf("%d modify actions were sent for a stop entry", n)
	}
}

// Hyperliquid's modify places what is left, so a part filled order resized to
// what has already traded, or less, would go back on the book at that size in
// full: 0.001 asked for after 0.002 filled is 0.003 traded. Refused, the way
// nothing is sent.
func TestHyperliquidAmendBelowTheFilledPartIsRefused(t *testing.T) {
	f := newFakeHL(t)
	tr := newHLTrader(t)

	_, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "9001", Side: domain.Buy, Type: domain.Limit,
		Price: 80000, Qty: 0.001, Filled: 0.002, ClientOrderID: testCoid,
	})
	if err == nil {
		t.Fatal("an amendment to less than has already filled was sent")
	}
	if n := len(f.actionsOf("batchModify")); n != 0 {
		t.Errorf("%d modify actions sent, want none", n)
	}
}

// Hyperliquid answers an order with its id and nothing else: {"resting":
// {"oid": ...}} or "waitingForTrigger". The entry handed back has to say what
// was placed all the same, because it is what the browser draws until the
// next listing, and Hyperliquid's stream never sends an open order's details.
// Found on the first live order: a resting limit at 1.3006 showed in the
// blotter with no price, a size of zero and no line on the chart.
func TestHyperliquidEntrySaysWhatWasPlaced(t *testing.T) {
	newFakeHL(t)
	tr := newHLTrader(t)

	entry, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.001, Price: 50000,
		ClientOrderID: testCoid,
	})
	if err != nil {
		t.Fatal(err)
	}
	if entry.Symbol != "BTCUSDC" || entry.Side != domain.Buy || entry.Type != domain.Limit {
		t.Errorf("entry %+v: want a BTCUSDC buy limit", entry)
	}
	if entry.Price != 50000 || entry.Qty != 0.001 {
		t.Errorf("entry price %g qty %g, want 50000 and 0.001", entry.Price, entry.Qty)
	}
	if entry.AtMS == 0 {
		t.Error("entry has no time")
	}
}

func TestHyperliquidStopEntrySaysItsTrigger(t *testing.T) {
	f := newFakeHL(t)
	f.onAction = func(a map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
			"data": map[string]any{"statuses": []any{"waitingForTrigger"}}}}
	}
	tr := newHLTrader(t)

	entry, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Stop, Qty: 0.001,
		TriggerPrice: 90000, ClientOrderID: testCoid,
	})
	if err != nil {
		t.Fatal(err)
	}
	if entry.Symbol != "BTCUSDC" || entry.Side != domain.Buy || entry.Qty != 0.001 {
		t.Errorf("entry %+v: want a BTCUSDC buy of 0.001", entry)
	}
	if entry.TriggerPrice != 90000 {
		t.Errorf("trigger %g, want 90000", entry.TriggerPrice)
	}
	if entry.Price != 0 {
		t.Errorf("price %g on a stop entry: the limit it crosses at is not its level", entry.Price)
	}
}

// A protective leg is answered "waitingForTrigger" and nothing else. What
// comes back has to name its level and the client id it went out with, or
// the ledger records a leg it can never find again: on the live venue both
// legs of a closed position stayed open in the ledger, under an id the venue
// had never seen and with no level.
func TestHyperliquidLegSaysItsLevelAndID(t *testing.T) {
	f := newFakeHL(t)
	withBook(f, "83000", "83010")
	f.onAction = func(a map[string]any) any {
		status := any(map[string]any{"filled": map[string]any{"oid": 501, "totalSz": "0.001", "avgPx": "83011"}})
		if a["grouping"] == "positionTpsl" {
			status = "waitingForTrigger"
		}
		return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
			"data": map[string]any{"statuses": []any{status}}}}
	}
	tr := newHLTrader(t)

	_, legs, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Sell, Type: domain.Market, Qty: 0.001,
		ClientOrderID: testCoid, TakeProfit: 70000, StopLoss: 90000,
	})
	if err != nil {
		t.Fatal(err)
	}
	sent := map[string]bool{}
	for _, a := range f.actionsOf("order")[1:] {
		c, _ := orderOf(t, a)["c"].(string)
		sent[strings.TrimPrefix(c, "0x")] = true
	}
	want := map[domain.OrderPurpose]float64{domain.PurposeTP: 70000, domain.PurposeSL: 90000}
	for _, l := range legs {
		if l.TriggerPrice != want[l.Purpose] {
			t.Errorf("%s leg trigger %g, want %g", l.Purpose, l.TriggerPrice, want[l.Purpose])
		}
		if !sent[l.ClientOrderID] {
			t.Errorf("%s leg client id %q is not one that was sent", l.Purpose, l.ClientOrderID)
		}
		if l.Type == domain.Stop {
			t.Errorf("%s leg read as a stop entry", l.Purpose)
		}
	}
}

// Hyperliquid places a modified order post-only whatever it is sent with, and
// when the new price would trade at once it refuses the new order having
// already cancelled the old one. Dragged across the market on the live venue,
// a resting TRX buy simply vanished. So a modify that would cross is refused
// here, in words, and nothing is sent.
func TestHyperliquidAmendThroughTheMarketIsRefused(t *testing.T) {
	f := newFakeHL(t)
	withBook(f, "83000", "83010")
	tr := newHLTrader(t)

	_, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "9001", Side: domain.Buy, Type: domain.Limit,
		Price: 83010, Qty: 0.001, ClientOrderID: testCoid,
	})
	if err == nil || !strings.Contains(err.Error(), "cancel") {
		t.Errorf("a buy moved onto the ask: err %v, want a refusal that says the venue would cancel it", err)
	}
	// Said as declined, not as the venue refusing: nothing was sent, and the
	// order path answers the two differently.
	if declined := (exchange.Declined{}); !errors.As(err, &declined) {
		t.Errorf("a move through the market came back as %T, want exchange.Declined", err)
	}
	_, err = tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "9001", Side: domain.Sell, Type: domain.Limit,
		Price: 82000, Qty: 0.001, ClientOrderID: testCoid,
	})
	if err == nil {
		t.Error("a sell moved under the bid was sent")
	}
	if n := len(f.actionsOf("batchModify")); n != 0 {
		t.Fatalf("%d modifies sent, want none", n)
	}

	// One that rests where it lands still goes.
	f.onAction = func(a map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
			"data": map[string]any{"statuses": []any{map[string]any{"resting": map[string]any{"oid": 9002}}}}}}
	}
	if _, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "9001", Side: domain.Buy, Type: domain.Limit,
		Price: 82000, Qty: 0.001, ClientOrderID: testCoid,
	}); err != nil {
		t.Fatalf("a buy moved below the bid: %v", err)
	}
	if n := len(f.actionsOf("batchModify")); n != 1 {
		t.Errorf("%d modifies sent, want 1", n)
	}
}

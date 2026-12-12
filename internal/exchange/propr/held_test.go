package propr

import (
	"context"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func breakout(side domain.Side, level float64) domain.PlaceOrder {
	return domain.PlaceOrder{Symbol: "BTCUSDC", Side: side, Type: domain.Stop, Qty: 0.001,
		TriggerPrice: level, ClientOrderID: strings.Repeat("a", 32)}
}

// A breakout entry is held, not sent: Propr refuses a stop with no position
// behind it (13065, probed 2026-12-01). It rests here as an open stop, listed
// with the account's orders.
func TestBreakoutIsHeldNotSent(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	o, legs, err := tr.Place(context.Background(), breakout(domain.Buy, 65000))
	if err != nil {
		t.Fatal(err)
	}
	if len(f.sent) != 0 || len(legs) != 0 {
		t.Fatalf("sent %d orders, want none", len(f.sent))
	}
	if !isHeld(o.VenueOrderID) || o.Type != domain.Stop || o.Status != domain.StatusOpen ||
		o.TriggerPrice != 65000 || o.ClientOrderID != strings.Repeat("a", 32) {
		t.Fatalf("held %+v", o)
	}
	open, err := tr.AccountOpenOrders(context.Background())
	if err != nil || len(open) != 1 || open[0].VenueOrderID != o.VenueOrderID {
		t.Fatalf("open %+v %v", open, err)
	}
}

// Propr's mark reaching the level sends the market order, under the stop's
// own client id so the ledger row becomes it; short of the level, nothing.
func TestBreakoutFiresAtItsLevel(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	held, _, _ := tr.Place(context.Background(), breakout(domain.Buy, 65000))
	var got []domain.AccountEvent
	s := &stream{t: tr, sink: func(e domain.AccountEvent) { got = append(got, e) }, held: map[string]wirePosition{}}

	if due := tr.noteMarks(map[string]string{"BTC": "64999"}); len(due) != 0 {
		t.Fatal("fired below the level")
	}
	due := tr.noteMarks(map[string]string{"BTC": "65001"})
	if len(due) != 1 {
		t.Fatalf("due %d at the level", len(due))
	}
	s.fire(due[0])
	if len(f.sent) != 1 {
		t.Fatalf("sent %d", len(f.sent))
	}
	m := f.sent[0]
	if m.Type != "market" || m.Side != "buy" || m.PositionSide != "long" || m.ReduceOnly ||
		m.Quantity != "0.001" || m.IntentID != intentOf(strings.Repeat("a", 32)) {
		t.Fatalf("market order %+v", m)
	}
	// The ledger row still has the held id, and the ledger will not let a
	// finished order under another id end it (Hyperliquid's modify guard). So
	// the row is handed over first by an update that has not finished, under
	// the new id, and the fill follows under that id.
	if len(got) != 2 {
		t.Fatalf("events %+v", got)
	}
	hand, fill := got[0].Order, got[1].Order
	if hand.ClientOrderID != strings.Repeat("a", 32) || hand.Status.Done() || isHeld(hand.VenueOrderID) ||
		hand.FilledQty <= 0 {
		t.Fatalf("handover %+v", hand)
	}
	if fill.VenueOrderID != hand.VenueOrderID || fill.Status != domain.StatusFilled {
		t.Fatalf("fill %+v", fill)
	}
	if again := tr.noteMarks(map[string]string{"BTC": "65100"}); len(again) != 0 {
		t.Fatal("fired twice")
	}
	if o, _ := tr.Order(context.Background(), "BTCUSDC", held.VenueOrderID, ""); o.Status.Done() || o.FilledQty <= 0 {
		t.Fatalf("asked after it fired: %+v", o)
	}
}

// A sell stop below the market is the same the other way up.
func TestBreakdownFires(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	tr.Place(context.Background(), breakout(domain.Sell, 55000))
	if len(tr.noteMarks(map[string]string{"BTC": "55001"})) != 0 {
		t.Fatal("fired above the level")
	}
	if len(tr.noteMarks(map[string]string{"BTC": "54990"})) != 1 {
		t.Fatal("did not fire through the level")
	}
}

// Cancelling or moving one asks Propr nothing; a moved one keeps its client id.
func TestBreakoutCancelAndMove(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	ctx := context.Background()
	held, _, _ := tr.Place(ctx, breakout(domain.Buy, 65000))
	moved, err := tr.AmendOrder(ctx, domain.OrderAmend{Symbol: "BTCUSDC", VenueOrderID: held.VenueOrderID,
		TriggerPrice: 66000})
	if err != nil || moved.TriggerPrice != 66000 || moved.ClientOrderID != held.ClientOrderID ||
		moved.VenueOrderID == held.VenueOrderID {
		t.Fatalf("moved %+v %v", moved, err)
	}
	if len(tr.noteMarks(map[string]string{"BTC": "65500"})) != 0 {
		t.Fatal("the old level still fires")
	}
	c, err := tr.Cancel(ctx, "BTCUSDC", moved.VenueOrderID, true)
	if err != nil || c.Status != domain.StatusCanceled {
		t.Fatalf("cancel %+v %v", c, err)
	}
	if len(tr.noteMarks(map[string]string{"BTC": "70000"})) != 0 || len(f.sent) != 0 || len(f.cancels) != 0 {
		t.Fatal("a cancelled stop fired, or Propr was asked")
	}
}

// A cancelled stop stays cancelled. It is spelled out whole in its id, and
// asking about a held stop is how one is re-armed after a restart, so the
// reseat pass that asked about it once it left the listing put it back on
// watch: on 2026-12-11 a breakout entry cancelled at 46,732 came back and sold
// 0.23747 BTC at the market minutes later. Nor can a move bring one back.
func TestACancelledBreakoutIsNeverReArmed(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	ctx := context.Background()
	held, _, _ := tr.Place(ctx, breakout(domain.Sell, 46732))
	if _, err := tr.Cancel(ctx, "BTCUSDC", held.VenueOrderID, true); err != nil {
		t.Fatal(err)
	}

	// The mark already past the level, as it was.
	tr.noteMarks(map[string]string{"BTC": "46720"})
	o, err := tr.Order(ctx, "BTCUSDC", held.VenueOrderID, held.ClientOrderID)
	if err != nil || o.Status != domain.StatusCanceled {
		t.Fatalf("asked after the cancel: %+v %v, want it cancelled", o, err)
	}
	if len(f.sent) != 0 {
		t.Fatalf("sent %d orders for a cancelled stop", len(f.sent))
	}
	if open, _ := tr.AccountOpenOrders(ctx); len(open) != 0 {
		t.Fatalf("listed after the cancel: %+v", open)
	}
	if _, err := tr.AmendOrder(ctx, domain.OrderAmend{Symbol: "BTCUSDC", VenueOrderID: held.VenueOrderID,
		TriggerPrice: 46700}); err == nil {
		t.Fatal("moved a cancelled stop, which re-armed it")
	}
	if due := tr.noteMarks(map[string]string{"BTC": "46600"}); len(due) != 0 || len(f.sent) != 0 {
		t.Fatal("a cancelled stop fired")
	}
}

// After a restart the ledger still has the row; asking about it re-arms it,
// and one whose level has been passed meanwhile goes in at once.
func TestBreakoutSurvivesARestart(t *testing.T) {
	f := newFake(t)
	first := testTrader(t, f)
	held, _, _ := first.Place(context.Background(), breakout(domain.Buy, 65000))

	again := testTrader(t, f)
	again.noteMarks(map[string]string{"BTC": "64000"})
	o, err := again.Order(context.Background(), "BTCUSDC", held.VenueOrderID, held.ClientOrderID)
	if err != nil || o.Status != domain.StatusOpen || len(f.sent) != 0 {
		t.Fatalf("re-armed %+v %v", o, err)
	}
	if open, _ := again.AccountOpenOrders(context.Background()); len(open) != 1 {
		t.Fatalf("not listed after re-arming: %+v", open)
	}

	third := testTrader(t, f)
	third.noteMarks(map[string]string{"BTC": "65200"})
	o, err = third.Order(context.Background(), "BTCUSDC", held.VenueOrderID, held.ClientOrderID)
	if err != nil || o.Status.Done() || o.FilledQty <= 0 || isHeld(o.VenueOrderID) || len(f.sent) != 1 {
		t.Fatalf("passed while down: %+v %v, sent %d", o, err, len(f.sent))
	}
}

// A stop against the open side is a stop-loss, sent to Propr on the position.
func TestStopAgainstPositionIsSent(t *testing.T) {
	f := newFake(t)
	f.positions = []wirePosition{longBTC("0.001")}
	tr := testTrader(t, f)
	o, _, err := tr.Place(context.Background(), breakout(domain.Sell, 55000))
	if err != nil {
		t.Fatal(err)
	}
	if isHeld(o.VenueOrderID) || len(f.sent) != 1 {
		t.Fatalf("held a stop-loss: %+v", o)
	}
	if s := f.sent[0]; s.Type != "stop_market" || s.PositionID != "urn:prp-position:P" || !s.ReduceOnly {
		t.Fatalf("sent %+v", s)
	}
}

func TestHeldIDRoundTrip(t *testing.T) {
	id := heldID(domain.Sell, "54321.5", "0.0012", strings.Repeat("b", 32))
	h, ok := parseHeld(id)
	if !ok || h.Side != domain.Sell || h.Trigger != "54321.5" || h.Qty != "0.0012" || h.Coid != strings.Repeat("b", 32) {
		t.Fatalf("%+v %v", h, ok)
	}
	if _, ok := parseHeld("urn:prp-order:x"); ok {
		t.Fatal("a Propr id read as held")
	}
}

// A breakout entry carries the leverage it was sized at to Propr when it is
// held, as every other order does. It was set only past the hold, so the
// market order at the level went in at whatever Propr already had: sized at
// 2x and margined at 1x, refused with 13154, insufficient balance, on
// 2026-12-07.
func TestBreakoutSetsItsLeverageWhenHeld(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	req := breakout(domain.Buy, 65000)
	req.Leverage = 2
	if _, _, err := tr.Place(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if len(f.puts) != 1 {
		t.Fatalf("set the leverage %d times, want once", len(f.puts))
	}
	if lev, _ := f.puts[0]["leverage"].(float64); lev != 2 {
		t.Errorf("set leverage %v, want 2", f.puts[0]["leverage"])
	}
}

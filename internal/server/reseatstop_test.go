package server

import (
	"errors"
	"net/http"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// Moving a stop entry on a venue that will not amend one.
//
// A stop entry is not modified in place. Dragging the line answered with a
// refusal and told the reader to
// withdraw the order and place another by hand, which is a description of the
// work this now does for them.
//
// The order of operations is the whole of it. Everything that can refuse the
// new level refuses before anything is taken off the book, and the moment the
// old order is gone the reader has to be told the truth about what is resting,
// whichever way the replacement goes.

// restingStop is a stop entry waiting above the market, the shape the chart
// draws a white line for. The desk marks BTCUSDT at 50,000, so a buy stop
// triggers above that.
func restingStop(t *testing.T) (*Server, http.Handler, *fakeAccount, *fakeLedger, uuid.UUID) {
	t.Helper()
	s, h, acct := desk(t)

	led := newFakeLedger()
	s.trading.Ledger = led

	id := uuid.New()
	row := store.OrderRow{
		ID: id, UserID: member.user.ID, Venue: domain.Hyperliquid, Symbol: "BTCUSDT",
		ClientOrderID: "0123456789abcdef0123456789ab0002", VenueOrderID: "V-7",
		Purpose: domain.PurposeEntry, Side: domain.Buy, Type: domain.Stop,
		TriggerPrice: 51000, Qty: 0.002, Status: domain.StatusOpen,
	}
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row

	acct.trader.placed = domain.Order{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Buy, Type: domain.Stop,
		VenueOrderID: "V-8", TriggerPrice: 52000, Qty: 0.002, Status: domain.StatusOpen,
	}
	return s, h, acct, led, id
}

// The drag that used to be refused. One order comes off the book and another
// goes on at the level asked for, and the answer is the new order rather than
// the old one moved.
func TestMovingAStopEntryTakesItOffAndPutsItBackAtTheNewLevel(t *testing.T) {
	_, h, acct, _, id := restingStop(t)

	says(t, amend(t, h, id.String(), map[string]any{"trigger_price": 52000.0}), http.StatusOK, "")

	if len(acct.trader.canceled) != 1 {
		t.Fatalf("withdrew %d orders, want 1", len(acct.trader.canceled))
	}
	gone := acct.trader.canceled[0]
	if gone.venueOrderID != "V-7" {
		t.Errorf("withdrew %q, want the resting order V-7", gone.venueOrderID)
	}
	// A conditional order is named as one on the cancel.
	if !gone.trigger {
		t.Error("the withdrawal did not say the order is a conditional one")
	}

	if len(acct.trader.placeSeen) != 1 {
		t.Fatalf("placed %d orders, want 1", len(acct.trader.placeSeen))
	}
	sent := acct.trader.placeSeen[0]
	if sent.Type != domain.Stop || sent.TriggerPrice != 52000 {
		t.Errorf("placed %s at %v, want a stop at 52000", sent.Type, sent.TriggerPrice)
	}
	// Everything the amendment did not change comes off the old row.
	if sent.Side != domain.Buy || sent.Qty != 0.002 {
		t.Errorf("placed %s %v, want buy 0.002", sent.Side, sent.Qty)
	}
	// A new order is a new claim on the ledger. Reusing the old client order id
	// would collide with the row that is already there and answer a move with
	// "already sent".
	if sent.ClientOrderID == "" || sent.ClientOrderID == "0123456789abcdef0123456789ab0002" {
		t.Errorf("client order id %q, want a new one", sent.ClientOrderID)
	}
	// And nothing went through the venue's amendment, which is what refuses.
	if len(acct.trader.orderAmends) != 0 {
		t.Errorf("sent %d amendments to a venue that has none for a stop", len(acct.trader.orderAmends))
	}
}

// The levels on a stop entry are a plan this side holds until the entry fills.
// They belong to the order, so they have to follow it onto the new one, or a
// dragged entry quietly loses its stop.
func TestTheReplacementCarriesTheLevelsTheEntryWasHolding(t *testing.T) {
	_, h, acct, led, id := restingStop(t)
	row := led.byID[id]
	row.TakeProfit, row.StopLoss = 56000, 49000
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row

	says(t, amend(t, h, id.String(), map[string]any{"trigger_price": 52000.0}), http.StatusOK, "")

	if len(acct.trader.placeSeen) != 1 {
		t.Fatalf("placed %d orders, want 1", len(acct.trader.placeSeen))
	}
	sent := acct.trader.placeSeen[0]
	if sent.TakeProfit != 56000 || sent.StopLoss != 49000 {
		t.Errorf("placed with tp %v sl %v, want the 56000 and 49000 the entry held",
			sent.TakeProfit, sent.StopLoss)
	}
}

// Nothing comes off the book for an amendment that was never going to work.
// The desk marks BTCUSDT at 50,000, and a level a tenth of that is a decimal
// point in the wrong place, refused whatever kind of entry it would make.
func TestAStopIsNotWithdrawnForALevelTheVenueWouldRefuse(t *testing.T) {
	_, h, acct, _, id := restingStop(t)

	says(t, amend(t, h, id.String(), map[string]any{"trigger_price": 5100.0}),
		http.StatusBadRequest, "check the decimal point")

	if len(acct.trader.canceled) != 0 {
		t.Error("the resting order was withdrawn for an amendment that was then refused")
	}
	if len(acct.trader.placeSeen) != 0 {
		t.Error("an order was placed for an amendment that was refused")
	}
}

// The window this trade-off buys, said out loud. Between the two calls there is
// nothing resting, and if the second one fails the reader's order is gone: that
// is the one outcome they must not have to work out from a silence.
func TestWhenTheReplacementIsRefusedTheAnswerSaysTheOrderIsGone(t *testing.T) {
	_, h, acct, _, id := restingStop(t)
	acct.trader.placeErr = errors.New("hyperliquid: -2021 Order would immediately trigger")

	rec := amend(t, h, id.String(), map[string]any{"trigger_price": 52000.0})
	says(t, rec, http.StatusBadGateway, "withdrawn")
	says(t, rec, http.StatusBadGateway, "nothing is resting")
	// The venue's own reason for refusing the replacement, not swallowed.
	says(t, rec, http.StatusBadGateway, "Order would immediately trigger")

	if len(acct.trader.canceled) != 1 {
		t.Fatalf("withdrew %d orders, want the 1 that is now gone", len(acct.trader.canceled))
	}
}

// A withdrawal that fails leaves the order where it was, so the answer is about
// the order that is still resting rather than about one that is not.
func TestAStopThatCannotBeWithdrawnIsStillResting(t *testing.T) {
	_, h, acct, _, id := restingStop(t)
	acct.trader.cancelErr = errors.New("hyperliquid: -2011 Unknown order sent")

	rec := amend(t, h, id.String(), map[string]any{"trigger_price": 52000.0})
	says(t, rec, http.StatusBadGateway, "Unknown order sent")

	if len(acct.trader.placeSeen) != 0 {
		t.Error("a replacement was placed while the old order may still be resting")
	}
}

// A limit is amendable everywhere, and is the case this must not disturb.
func TestALimitIsStillAmendedRatherThanReseated(t *testing.T) {
	_, h, acct, _, id := resting(t)

	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}), http.StatusOK, "")

	if len(acct.trader.orderAmends) != 1 {
		t.Fatalf("sent %d amendments, want 1", len(acct.trader.orderAmends))
	}
	if len(acct.trader.canceled) != 0 {
		t.Error("a limit was withdrawn rather than amended")
	}
}

// An amendment to where the order already is would take it off the book and
// put an identical one back: a new id, a place at the back of the queue, and a
// window with nothing resting, all to arrive where it started.
//
// Reachable from the chart, which sends the level it is holding whenever a line
// is let go, and from a press that commits a resize without moving anything.
func TestAnAmendmentToWhereTheStopAlreadyIsSendsNothing(t *testing.T) {
	_, h, acct, _, id := restingStop(t)

	says(t, amend(t, h, id.String(), map[string]any{"trigger_price": 51000.0}),
		http.StatusBadRequest, "already where you are putting it")

	if len(acct.trader.canceled) != 0 || len(acct.trader.placeSeen) != 0 {
		t.Error("the order was withdrawn and replaced to leave it exactly where it was")
	}
}

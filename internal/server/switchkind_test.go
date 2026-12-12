package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// An entry dragged to the other side of the market changes kind.
//
// The side of the market is what names an entry: a buy below it is a limit and
// a buy above it is a stop, and the ticket places by that table. Moving an
// order kept the kind it was placed as, so a stop buy dragged under the price
// was refused as a stop that would fire at once, and the reader had to cancel
// it and place a limit by hand. Live, on Propr BTCUSDC, on 2026-12-12: three
// refusals in two minutes, each followed by a cancel and a new order.
//
// The desk marks BTCUSDT at 50,000 throughout.

// The drag that was refused. The stop comes off the book and a limit goes on
// at the level the line was let go at, with the plan the entry was holding.
func TestAStopBuyDraggedBelowTheMarketBecomesALimit(t *testing.T) {
	_, h, acct, led, id := restingStop(t)
	row := led.byID[id]
	row.TakeProfit, row.StopLoss = 51500, 48000
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row
	// A thin answer, so what the tab is told comes from what was sent.
	acct.trader.placed = domain.Order{VenueOrderID: "V-8", Status: domain.StatusOpen}

	rec := amend(t, h, id.String(), map[string]any{"trigger_price": 49000.0})
	answers(t, rec, `"type":"limit"`)
	answers(t, rec, `"price":49000`)

	if len(acct.trader.canceled) != 1 || acct.trader.canceled[0].venueOrderID != "V-7" {
		t.Fatalf("withdrew %+v, want the resting stop V-7", acct.trader.canceled)
	}
	// The order coming off is the stop, so it is named as a conditional one.
	if !acct.trader.canceled[0].trigger {
		t.Error("the stop was withdrawn as though it were a limit")
	}
	if len(acct.trader.placeSeen) != 1 {
		t.Fatalf("placed %d orders, want 1", len(acct.trader.placeSeen))
	}
	sent := acct.trader.placeSeen[0]
	if sent.Type != domain.Limit || sent.Price != 49000 || sent.TriggerPrice != 0 {
		t.Errorf("placed %s at price %v trigger %v, want a limit at 49000 and no trigger",
			sent.Type, sent.Price, sent.TriggerPrice)
	}
	if sent.Side != domain.Buy || sent.Qty != 0.002 {
		t.Errorf("placed %s %v, want buy 0.002", sent.Side, sent.Qty)
	}
	if sent.TakeProfit != 51500 || sent.StopLoss != 48000 {
		t.Errorf("placed with tp %v sl %v, want the 51500 and 48000 the entry held",
			sent.TakeProfit, sent.StopLoss)
	}
	if len(led.claimed) != 1 || led.claimed[0].Type != domain.Limit || led.claimed[0].Price != 49000 {
		t.Errorf("recorded %+v, want one limit row at 49000", led.claimed)
	}
	if len(acct.trader.orderAmends) != 0 {
		t.Errorf("sent %d amendments; no venue turns a stop into a limit in place",
			len(acct.trader.orderAmends))
	}
}

// The other way: a limit buy dragged over the price is a breakout, not a limit
// that takes the book at once.
func TestALimitBuyDraggedAboveTheMarketBecomesAStop(t *testing.T) {
	_, h, acct, led, id := resting(t)
	row := led.byID[id]
	row.Price = 49000
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row
	acct.trader.placed = domain.Order{VenueOrderID: "V-8", Status: domain.StatusOpen}

	rec := amend(t, h, id.String(), map[string]any{"price": 51000.0})
	answers(t, rec, `"type":"stop"`)
	answers(t, rec, `"trigger_price":51000`)

	if len(acct.trader.canceled) != 1 || acct.trader.canceled[0].venueOrderID != "V-1" {
		t.Fatalf("withdrew %+v, want the resting limit V-1", acct.trader.canceled)
	}
	if acct.trader.canceled[0].trigger {
		t.Error("the limit was withdrawn as though it were a conditional order")
	}
	if len(acct.trader.placeSeen) != 1 {
		t.Fatalf("placed %d orders, want 1", len(acct.trader.placeSeen))
	}
	sent := acct.trader.placeSeen[0]
	if sent.Type != domain.Stop || sent.TriggerPrice != 51000 || sent.Price != 0 {
		t.Errorf("placed %s at price %v trigger %v, want a stop triggering at 51000 with no price",
			sent.Type, sent.Price, sent.TriggerPrice)
	}
	if len(acct.trader.orderAmends) != 0 {
		t.Errorf("sent %d amendments; a limit cannot be modified into a stop", len(acct.trader.orderAmends))
	}
}

// A sell is the mirror: a limit sell rests above the market, so one dragged
// under it is the breakdown.
func TestALimitSellDraggedBelowTheMarketBecomesAStop(t *testing.T) {
	_, h, acct, led, id := resting(t)
	row := led.byID[id]
	row.Side, row.Price = domain.Sell, 51000
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row
	acct.trader.placed = domain.Order{VenueOrderID: "V-8", Status: domain.StatusOpen}

	answers(t, amend(t, h, id.String(), map[string]any{"price": 49000.0}), `"type":"stop"`)

	if len(acct.trader.placeSeen) != 1 {
		t.Fatalf("placed %d orders, want 1", len(acct.trader.placeSeen))
	}
	sent := acct.trader.placeSeen[0]
	if sent.Side != domain.Sell || sent.Type != domain.Stop || sent.TriggerPrice != 49000 {
		t.Errorf("placed %s %s at %v, want a sell stop at 49000", sent.Side, sent.Type, sent.TriggerPrice)
	}
}

// A stop moved along its own side of the market stays a stop, and a limit
// moved along its own side is still amended in place, keeping its id and its
// place in the queue.
func TestAnEntryMovedOnItsOwnSideKeepsItsKind(t *testing.T) {
	_, h, acct, _, id := resting(t)
	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}), http.StatusOK, "")
	if len(acct.trader.orderAmends) != 1 || acct.trader.orderAmends[0].Type != domain.Limit {
		t.Errorf("amended %+v, want the limit amended in place", acct.trader.orderAmends)
	}
	if len(acct.trader.canceled) != 0 {
		t.Error("a limit moved below the market was withdrawn rather than amended")
	}

	_, h, acct, _, id = restingStop(t)
	says(t, amend(t, h, id.String(), map[string]any{"trigger_price": 52000.0}), http.StatusOK, "")
	if len(acct.trader.placeSeen) != 1 || acct.trader.placeSeen[0].Type != domain.Stop {
		t.Errorf("placed %+v, want a stop", acct.trader.placeSeen)
	}
}

// A resize says nothing about where the order is, so it never changes kind,
// wherever the market has gone since the order was placed.
func TestAResizeDoesNotChangeTheKind(t *testing.T) {
	_, h, acct, led, id := resting(t)
	row := led.byID[id]
	row.Price = 49000
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row

	says(t, amend(t, h, id.String(), map[string]any{"qty": 0.003}), http.StatusOK, "")
	if len(acct.trader.orderAmends) != 1 || acct.trader.orderAmends[0].Type != domain.Limit {
		t.Errorf("amended %+v, want the limit resized in place", acct.trader.orderAmends)
	}
	if len(acct.trader.placeSeen) != 0 {
		t.Error("a resize placed a new order")
	}
}

// Part of the order has filled: a position with its bracket placed on it, and
// a remainder resting. Withdrawing that and placing the full size as a stop
// would buy what was already bought, so it is refused before anything moves.
func TestAPartlyFilledEntryIsNotTurnedIntoTheOtherKind(t *testing.T) {
	_, h, acct, led, id := resting(t)
	row := led.byID[id]
	row.Price, row.FilledQty, row.Status = 49000, 0.001, domain.StatusPartial
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row

	says(t, amend(t, h, id.String(), map[string]any{"price": 51000.0}),
		http.StatusBadRequest, "Part of this order has filled")

	if len(acct.trader.canceled) != 0 || len(acct.trader.placeSeen) != 0 || len(acct.trader.orderAmends) != 0 {
		t.Error("something was sent for an amendment that was refused")
	}
}

// Only entries change kind. A limit that closes a position is a price to get
// out at, and a stop there would be a stop loss nobody asked for.
func TestAClosingLimitKeepsItsKind(t *testing.T) {
	s, h, acct := desk(t)
	led := newFakeLedger()
	s.trading.Ledger = led

	id := uuid.New()
	row := store.OrderRow{
		ID: id, UserID: member.user.ID, Venue: domain.Hyperliquid, Symbol: "BTCUSDT",
		ClientOrderID: "0123456789abcdef0123456789ab0003", VenueOrderID: "V-3",
		Purpose: domain.PurposeClose, Side: domain.Sell, Type: domain.Limit, ReduceOnly: true,
		Price: 51000, Qty: 0.002, Status: domain.StatusOpen,
	}
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row
	acct.trader.orderAmended = domain.Order{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Sell, Type: domain.Limit,
		VenueOrderID: "V-3", Price: 49000, Qty: 0.002, Status: domain.StatusOpen,
	}

	says(t, amend(t, h, id.String(), map[string]any{"price": 49000.0}), http.StatusOK, "")
	if len(acct.trader.orderAmends) != 1 || acct.trader.orderAmends[0].Type != domain.Limit {
		t.Errorf("amended %+v, want the closing limit amended as a limit", acct.trader.orderAmends)
	}
	if len(acct.trader.placeSeen) != 0 || len(acct.trader.canceled) != 0 {
		t.Error("a closing limit was withdrawn and replaced")
	}
}

// answers checks an amendment went through and that the order it answers with
// says what the tab will draw.
func answers(t *testing.T, rec *httptest.ResponseRecorder, fragment string) {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), fragment) {
		t.Errorf("answer %s, want it to carry %s", rec.Body.String(), fragment)
	}
}

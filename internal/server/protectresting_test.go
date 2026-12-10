package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// Changing the target and stop on an order that has not filled.
//
// The rule this is about: the levels have to end up somewhere the terminal can
// read them back, and where they go depends on whether the venue can hold them
// yet. It could not, and the route answered 502 with the exchange's own
// complaint quoted at somebody who had done nothing wrong, so a bracket
// could be set when an order was placed and never changed afterwards.

// restingOrder puts one entry in the ledger and returns the server, the
// handler, the account behind it and the row's id.
func restingOrder(t *testing.T) (*Server, http.Handler, *fakeAccount, *fakeLedger, uuid.UUID) {
	t.Helper()
	s, h, acct := desk(t)

	led := newFakeLedger()
	s.trading.Ledger = led

	id := uuid.New()
	row := store.OrderRow{
		ID: id, UserID: member.user.ID, Venue: domain.Hyperliquid, Symbol: "BTCUSDT",
		ClientOrderID: "0123456789abcdef0123456789ab0001", VenueOrderID: "V-1",
		Purpose: domain.PurposeEntry, Side: domain.Buy, Type: domain.Limit,
		Price: 70000, Qty: 0.002, Status: domain.StatusOpen,
	}
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row

	return s, h, acct, led, id
}

func protect(t *testing.T, h http.Handler, id uuid.UUID, tp, sl float64) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]any{"tp": tp, "sl": sl})
	if err != nil {
		t.Fatal(err)
	}
	r := localRequest("POST", "/api/orders/"+id.String()+"/protect", strings.NewReader(string(body)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("X-Forwarded-For", "198.51.100.9")
	r = asUser(r, *member.user)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// The case that was broken. The bracket is not carried on the entry, and its
// legs cannot be placed while there is nothing to reduce, so the levels are
// recorded as the plan protectOnFill places when the entry fills.
func TestLevelsOnAnUnfilledEntryAreRecordedRatherThanRefused(t *testing.T) {
	_, h, acct, led, id := restingOrder(t)

	rec := protect(t, h, id, 75000, 68000)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}

	if len(acct.trader.amended) != 0 {
		t.Errorf("the venue was asked to hold a bracket for an entry that has not filled: %+v",
			acct.trader.amended)
	}

	got, ok := led.levels[id]
	if !ok {
		t.Fatal("no levels were recorded, so nothing will place them on the fill")
	}
	if got[0] != 75000 || got[1] != 68000 {
		t.Errorf("levels = %v, want [75000 68000]", got)
	}
}

// A partial fill is a position, and a position can carry reduce-only orders. So
// that case still goes to the venue, exactly as before.
func TestLevelsGoToTheVenueOnceThereIsAPositionToReduce(t *testing.T) {
	_, h, acct, _, id := restingOrder(t)
	acct.snap.Positions = []domain.Position{
		{Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Qty: 0.001, Side: domain.Buy, Entry: 70000},
	}

	if rec := protect(t, h, id, 75000, 68000); rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}

	if len(acct.trader.amended) != 1 {
		t.Fatalf("the venue was asked %d times, want 1", len(acct.trader.amended))
	}
	if a := acct.trader.amended[0]; a.TakeProfit != 75000 || a.StopLoss != 68000 {
		t.Errorf("the venue was sent %v/%v, want 75000/68000", a.TakeProfit, a.StopLoss)
	}
}

// A position reported at zero is a market that is flat. Venues report a close
// as an update with no size rather than as a removal, and a row left at zero
// would send an order to reduce nothing.
func TestAPositionAtZeroDoesNotCountAsSomethingToReduce(t *testing.T) {
	_, h, acct, led, id := restingOrder(t)
	acct.snap.Positions = []domain.Position{
		{Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Qty: 0, Side: domain.Buy},
	}

	if rec := protect(t, h, id, 75000, 68000); rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}
	if len(acct.trader.amended) != 0 {
		t.Error("a flat market was treated as a position to reduce")
	}
	if _, ok := led.levels[id]; !ok {
		t.Error("no levels were recorded")
	}
}

// A venue that refuses for some other reason still refuses. The plan branch is
// for the one case the venue cannot be asked about, not a way to swallow every
// answer it gives.
func TestAVenueThatRefusesIsStillAnError(t *testing.T) {
	_, h, acct, led, id := restingOrder(t)
	acct.snap.Positions = []domain.Position{{Symbol: "BTCUSDT", Qty: 0.001, Side: domain.Buy}}
	acct.trader.amendErr = errors.New("that price is outside the allowed band")

	rec := protect(t, h, id, 75000, 68000)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502 (body %s)", rec.Code, rec.Body.String())
	}
	if _, ok := led.levels[id]; ok {
		t.Error("levels the venue refused were recorded, so the chart would draw a stop that does not exist")
	}
}

// Where the venue answered with legs, those orders are the record and the entry
// keeps none, otherwise the same bracket is on file twice.
func TestLegsFromTheVenueAreTheRecordAndTheEntryKeepsNone(t *testing.T) {
	_, h, acct, led, id := restingOrder(t)
	acct.snap.Positions = []domain.Position{
		{Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Qty: 0.002, Side: domain.Buy, Entry: 70000},
	}
	acct.trader.amendLegs = []domain.Order{
		{Purpose: domain.PurposeTP, Side: domain.Sell, Type: domain.Stop,
			TriggerPrice: 75000, VenueOrderID: "V-TP", Status: domain.StatusOpen},
		{Purpose: domain.PurposeSL, Side: domain.Sell, Type: domain.Stop,
			TriggerPrice: 68000, VenueOrderID: "V-SL", Status: domain.StatusOpen},
	}

	if rec := protect(t, h, id, 75000, 68000); rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}
	if _, ok := led.levels[id]; ok {
		t.Error("the entry kept levels as well as the legs, so the bracket is on file twice")
	}
	if len(led.claimed) != 2 {
		t.Errorf("%d legs recorded, want 2", len(led.claimed))
	}
	for _, row := range led.claimed {
		if row.ParentID == nil || *row.ParentID != id {
			t.Errorf("leg %s is not joined to its entry", row.ClientOrderID)
		}
		if !row.ReduceOnly {
			t.Errorf("leg %s is not reduce-only, so it could open rather than close", row.ClientOrderID)
		}
	}
}

// A ledger that will not take the plan must say so rather than answer 200 about
// levels nothing holds. This is the failure the whole route exists to avoid: a
// stop drawn on a chart that no exchange and no record knows about.
func TestAPlanTheLedgerRefusesIsNotReportedAsSuccess(t *testing.T) {
	_, h, _, led, id := restingOrder(t)
	led.levelsErr = errors.New("the database is not there")

	rec := protect(t, h, id, 75000, 68000)
	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want 500 (body %s)", rec.Code, rec.Body.String())
	}
}

// Not an entry, and not still resting: both refused before anything is asked.
func TestOnlyARestingEntryTakesLevelsThisWay(t *testing.T) {
	for _, c := range []struct {
		name string
		row  func(*store.OrderRow)
		want int
	}{
		{"a protective leg", func(r *store.OrderRow) { r.Purpose = domain.PurposeTP }, http.StatusConflict},
		{"already filled", func(r *store.OrderRow) { r.Status = domain.StatusFilled }, http.StatusConflict},
		{"already cancelled", func(r *store.OrderRow) { r.Status = domain.StatusCanceled }, http.StatusConflict},
	} {
		t.Run(c.name, func(t *testing.T) {
			_, h, acct, led, id := restingOrder(t)
			row := led.byID[id]
			c.row(&row)
			led.byID[id] = row

			rec := protect(t, h, id, 75000, 68000)
			if rec.Code != c.want {
				t.Errorf("status = %d, want %d (body %s)", rec.Code, c.want, rec.Body.String())
			}
			if len(acct.trader.amended) != 0 {
				t.Error("the venue was asked about an order that cannot take levels")
			}
		})
	}
}

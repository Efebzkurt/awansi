package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/google/uuid"
)

// What handleClosePosition and handleAmendOrder answer, branch by branch.
//
// Characterization tests, in the sense the ones beside them are: they assert
// what these two handlers do today, not what they ought to do. handlePlaceOrder
// was pulled apart behind exactly this kind of net; these two are the half of
// the order path that never got one, and they are next.
//
// Both are about an order or a position that already exists, so every sentence
// here is one somebody reads while holding a live position and trying to change
// it. That is why the strings are pinned and not only the statuses.

// --- closing ------------------------------------------------------------------

// closeReq sends one close and returns what came back. A nil body is the market
// close this route used to be, and is sent as no body at all rather than as
// "null", which is the case the handler's own comment is about.
func closeReq(t *testing.T, h http.Handler, venue, symbol string, body any) *httptest.ResponseRecorder {
	t.Helper()
	path := "/api/positions/" + venue + "/" + symbol + "/close"
	var r *http.Request
	if body == nil {
		r = localRequest("POST", path, nil)
	} else {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("encoding the request: %v", err)
		}
		r = localRequest("POST", path, strings.NewReader(string(raw)))
		r.Header.Set("Content-Type", "application/json")
	}
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("X-Forwarded-For", "198.51.100.11")
	r = asUser(r, *member.user)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// holding is a desk with one position open on BTCUSDT.
func holding(t *testing.T, qty float64) (*Server, http.Handler, *fakeAccount) {
	t.Helper()
	s, h, acct := desk(t)
	acct.snap.Positions = []domain.Position{
		{Symbol: "BTCUSDT", Side: domain.Buy, Qty: qty, Entry: 49000},
	}
	acct.trader.placed = domain.Order{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Sell,
		Type: domain.Market, Qty: qty, Status: domain.StatusFilled, VenueOrderID: "V-9",
	}
	return s, h, acct
}

func TestClosingRefusesAVenueItDoesNotKnow(t *testing.T) {
	_, h, _ := holding(t, 0.01)
	says(t, closeReq(t, h, "nasdaq", "BTCUSDT", nil), http.StatusBadRequest, "")
}

// The size comes from the venue rather than from the browser, so a market this
// account is not in has nothing to close and says so by name.
func TestClosingWhatIsNotOpenIsANotFound(t *testing.T) {
	_, h, _ := desk(t)
	says(t, closeReq(t, h, "hyperliquid", "ETHUSDT", nil),
		http.StatusNotFound, "There is no open position in ETHUSDT.")
}

// A position the snapshot still lists at zero is not a position.
func TestAPositionAtZeroIsNotSomethingToClose(t *testing.T) {
	_, h, _ := holding(t, 0)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", nil),
		http.StatusNotFound, "There is no open position in BTCUSDT.")
}

// The stream may not have caught up, so the venue is asked directly before the
// answer is "nothing there".
func TestClosingFallsBackToTheVenueWhenTheSnapshotHasNothing(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.positions = []domain.Position{
		{Symbol: "BTCUSDT", Side: domain.Sell, Qty: 0.004, Entry: 51000},
	}
	acct.trader.placed = domain.Order{Symbol: "BTCUSDT", Side: domain.Buy, Status: domain.StatusFilled}

	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", nil), http.StatusOK, "")
	if len(acct.trader.placeSeen) != 1 {
		t.Fatalf("sent %d orders, want 1", len(acct.trader.placeSeen))
	}
	sent := acct.trader.placeSeen[0]
	// The venue's own figure and the opposite side, which is what closing is.
	if sent.Qty != 0.004 || sent.Side != domain.Buy {
		t.Errorf("sent qty %v side %s, want 0.004 buy", sent.Qty, sent.Side)
	}
	if !sent.ReduceOnly {
		t.Error("a close was sent without reduce-only, so it can open a position")
	}
}

// And when the venue cannot be asked, that is a gateway failure rather than an
// answer about the position.
func TestClosingSaysSoWhenTheVenueWillNotListPositions(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.positionsErr = errors.New("hyperliquid: too many visits")
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", http.NoBody),
		http.StatusBadGateway, "too many visits")
}

func TestClosingRefusesABodyItCannotRead(t *testing.T) {
	_, h, _ := holding(t, 0.01)
	r := localRequest("POST", "/api/positions/hyperliquid/BTCUSDT/close",
		strings.NewReader("{not json"))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Forwarded-For", "198.51.100.12")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	says(t, rec, http.StatusBadRequest, "could not read that close")
}

func TestClosingRefusesAShareThatIsNotOne(t *testing.T) {
	_, h, _ := holding(t, 0.01)
	for _, f := range []float64{-0.5, 1.5, 2} {
		says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", map[string]any{"fraction": f}),
			http.StatusBadRequest, "a share of a position is between 0 and 1")
	}
}

// A full close sends the venue's figure untouched. Rounding it would leave a
// remainder, and a position that is nearly closed is still a position.
func TestAFullCloseSendsTheVenuesOwnSizeUnrounded(t *testing.T) {
	_, h, acct := holding(t, 0.0123456)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", nil), http.StatusOK, "")
	if got := acct.trader.placeSeen[0].Qty; got != 0.0123456 {
		t.Errorf("sent %v, want the venue's own 0.0123456", got)
	}
}

// A share is floored to the step, never raised: rounding up is how "close half"
// becomes an order the exchange refuses for exceeding the position.
func TestAPartialCloseIsFlooredToTheStep(t *testing.T) {
	_, h, acct := holding(t, 0.01)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", map[string]any{"fraction": 0.55}),
		http.StatusOK, "")
	// 0.01 * 0.55 = 0.0055, and the step is 0.001.
	if got := acct.trader.placeSeen[0].Qty; got < 0.00499 || got > 0.00501 {
		t.Errorf("sent %v, want 0.005", got)
	}
}

func TestAShareTooSmallToTradeIsRefused(t *testing.T) {
	_, h, _ := holding(t, 0.001)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", map[string]any{"fraction": 0.1}),
		http.StatusConflict, "smaller than the smallest size BTCUSDT can be traded in.")
}

// A limit close rests at a price rather than crossing the spread. Absent a
// price it rests at the live one, read from the feed rather than from the tab.
func TestALimitCloseWithNoPriceRestsAtTheLivePrice(t *testing.T) {
	_, h, acct := holding(t, 0.01)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", map[string]any{"type": "limit"}),
		http.StatusOK, "")
	sent := acct.trader.placeSeen[0]
	if sent.Type != domain.Limit || sent.Price != 50000 {
		t.Errorf("sent %s at %v, want a limit at the mark of 50000", sent.Type, sent.Price)
	}
}

func TestALimitCloseIsRoundedToTheTick(t *testing.T) {
	_, h, acct := holding(t, 0.01)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT",
		map[string]any{"type": "limit", "price": 50000.04}), http.StatusOK, "")
	// 50000.04 is off the 0.1 tick, and a price off the grid is refused on
	// arrival. Pinned to the number rather than to a range: a range wide enough
	// to hold 50000.04 is a range that passes when nothing rounds at all.
	if got := acct.trader.placeSeen[0].Price; math.Abs(got-50000) > 1e-9 {
		t.Errorf("sent %v, want exactly 50000", got)
	}
}

// No price from the browser and none from the feed is not a close that can be
// placed anywhere.
func TestALimitCloseWithNoPriceAnywhereIsRefused(t *testing.T) {
	s, h, _ := holding(t, 0.01)
	s.trading.Mark = func(domain.Venue, domain.Symbol) (float64, error) {
		return 0, refusal.New(refusal.Conflict, "no live price for BTCUSDT")
	}
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", map[string]any{"type": "limit"}),
		http.StatusConflict, "no live price")
}

func TestAVenueRefusingACloseIsAGatewayFailure(t *testing.T) {
	_, h, acct := holding(t, 0.01)
	acct.trader.placeErr = errors.New("hyperliquid: -2019 margin is insufficient")
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", nil),
		http.StatusBadGateway, "margin is insufficient")
}

// Closing counts as activity, so the reconciler looks sooner.
func TestClosingWakesTheReconciler(t *testing.T) {
	_, h, acct := holding(t, 0.01)
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", nil), http.StatusOK, "")
	if acct.touched == 0 {
		t.Error("closing a position did not touch the account")
	}
}

// --- amending -----------------------------------------------------------------

// amend sends one amendment against a row that is in the ledger.
func amend(t *testing.T, h http.Handler, id string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("encoding the request: %v", err)
	}
	r := localRequest("PATCH", "/api/orders/"+id, strings.NewReader(string(raw)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Forwarded-For", "198.51.100.13")
	r = asUser(r, *member.user)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// resting puts one open limit order in the ledger and returns its id.
func resting(t *testing.T) (*Server, http.Handler, *fakeAccount, *fakeLedger, uuid.UUID) {
	t.Helper()
	s, h, acct, led, id := restingOrder(t)
	acct.trader.orderAmended = domain.Order{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Buy, Type: domain.Limit,
		VenueOrderID: "V-1", Price: 48000, Qty: 0.002, Status: domain.StatusOpen,
	}
	return s, h, acct, led, id
}

func TestAmendRefusesABodyItCannotRead(t *testing.T) {
	_, h, _, _, id := resting(t)
	r := localRequest("PATCH", "/api/orders/"+id.String(), strings.NewReader("{nope"))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("X-Forwarded-For", "198.51.100.14")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	says(t, rec, http.StatusBadRequest, "could not read that amendment")
}

// Zero is how the browser says "leave this alone", so an amendment of nothing
// is a request that cannot mean anything.
func TestAmendRefusesAnAmendmentOfNothing(t *testing.T) {
	_, h, _, _, id := resting(t)
	says(t, amend(t, h, id.String(), map[string]any{}),
		http.StatusBadRequest, "an amendment has to change a price or a size")
}

func TestAmendRefusesAnOrderThisTerminalDoesNotKnow(t *testing.T) {
	_, h, _, _, _ := resting(t)
	// A venue id rather than one of ours, with no row behind it: the symbol
	// hint gets it past resolveOrder, and the handler then has nothing to
	// describe the amendment against.
	says(t, amend(t, h, "V-UNKNOWN?venue=hyperliquid&symbol=BTCUSDT",
		map[string]any{"price": 48000.0}),
		http.StatusNotFound, "no record of that order")
}

func TestAmendRefusesAnOrderThatIsNoLongerResting(t *testing.T) {
	_, h, _, led, id := resting(t)
	row := led.byID[id]
	row.Status = domain.StatusFilled
	led.byID[id] = row

	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}),
		http.StatusConflict, "no longer open, so it cannot be changed")
}

// The answer names the order by the client id it was placed with, whatever the
// venue sent back. Hyperliquid's modify gives the order a new venue id, and the
// client id is the only handle a tab can recognise it by afterwards: without
// it the tab held the order twice and a cancel left a copy on the chart.
func TestAnAmendmentAnswerKeepsTheClientID(t *testing.T) {
	_, h, acct, led, id := resting(t)
	acct.trader.orderAmended.VenueOrderID = "V-2"
	rec := amend(t, h, id.String(), map[string]any{"price": 48000.0})
	says(t, rec, http.StatusOK, "")
	var body struct {
		Order struct {
			VenueOrderID string `json:"venue_order_id"`
			COID         string `json:"coid"`
		} `json:"order"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if want := led.byID[id].ClientOrderID; body.Order.COID != want || body.Order.VenueOrderID != "V-2" {
		t.Errorf("answered %+v, want venue id V-2 and client id %s", body.Order, want)
	}
}

// The answer carries the bracket the entry holds. Moving an order does not move
// its target and stop, but on Propr the move is a cancel and a new order, and
// the new one reached the tab off the account stream, with no levels, before
// this answer did. The answer then merged onto that copy without them, and the
// TP and SL lines left the chart until the entry filled and they were placed.
func TestAnAmendmentAnswerKeepsTheBracket(t *testing.T) {
	_, h, acct, led, id := resting(t)
	row := led.byID[id]
	row.TakeProfit, row.StopLoss = 50000, 47000
	led.byID[id] = row
	acct.trader.orderAmended.VenueOrderID = "V-2"

	rec := amend(t, h, id.String(), map[string]any{"price": 48000.0})
	says(t, rec, http.StatusOK, "")
	var body struct {
		Order struct {
			TP float64 `json:"tp"`
			SL float64 `json:"sl"`
		} `json:"order"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Order.TP != 50000 || body.Order.SL != 47000 {
		t.Errorf("answered tp %v sl %v, want 50000 and 47000", body.Order.TP, body.Order.SL)
	}
}

// A move that gives the order a new exchange id leaves the row resting under
// it, whatever the account stream said about the old id meanwhile. On Propr the
// old order's cancel arrived over the stream before the move answered, ended
// the row by its venue id, and the answer could then only change the id: the
// row read canceled while the new order rested, so a reload showed it with no
// TP or SL, and the entry stayed "canceled" after it filled.
func TestAnAmendmentUnderANewIDLeavesTheRowResting(t *testing.T) {
	_, h, acct, led, id := resting(t)
	acct.trader.orderAmended.VenueOrderID = "V-2"
	// What the stream did while the move was in flight.
	acct.trader.amendHook = func() {
		row := led.byID[id]
		row.Status = domain.StatusCanceled
		led.byID[id] = row
	}

	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}), http.StatusOK, "")
	row := led.byID[id]
	if row.VenueOrderID != "V-2" || row.Status != domain.StatusOpen {
		t.Errorf("row is %s under %q, want open under V-2", row.Status, row.VenueOrderID)
	}
}

// Held to every rule a new order meets: the tick, the step, the minimum, and
// the decimal-point guard.
func TestAnAmendmentIsValidatedLikeANewOrder(t *testing.T) {
	_, h, _, _, id := resting(t)
	says(t, amend(t, h, id.String(), map[string]any{"qty": 0.0000001}),
		http.StatusBadRequest, "")
}

func TestAVenueRefusingAnAmendmentIsAGatewayFailure(t *testing.T) {
	_, h, acct, _, id := resting(t)
	acct.trader.orderAmendErr = errors.New("hyperliquid: -5027 No need to modify the order")
	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}),
		http.StatusBadGateway, "No need to modify the order")
}

// A move the trader turned down itself, before anything was sent, is the
// request being wrong rather than the venue failing. It answered 502 and was
// logged as a server error on the live account, for a limit dragged through
// the market, which is the terminal doing exactly what it should.
//
// Below the mark here, so the order stays a limit: the book's best ask can sit
// under a mark that lags it, and a buy dragged between the two is through the
// book while still under the price the server reads.
func TestAnAmendmentTheTraderDeclinedIsTheRequestsFault(t *testing.T) {
	_, h, acct, _, id := resting(t)
	acct.trader.orderAmendErr = fmt.Errorf("hyperliquid: amending V-1: %w",
		exchange.Declined{Msg: "49995 is through the market (49990)"})
	says(t, amend(t, h, id.String(), map[string]any{"price": 49995.0}),
		http.StatusBadRequest, "through the market")
}

// What is not being changed comes off the row, so an amendment that moves a
// price does not have to know the size.
func TestAnAmendmentCarriesTheHalfThatIsNotChanging(t *testing.T) {
	_, h, acct, _, id := resting(t)
	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}), http.StatusOK, "")

	if len(acct.trader.orderAmends) != 1 {
		t.Fatalf("sent %d amendments, want 1", len(acct.trader.orderAmends))
	}
	sent := acct.trader.orderAmends[0]
	if sent.Price != 48000 {
		t.Errorf("price = %v, want the new 48000", sent.Price)
	}
	if sent.Qty != 0.002 {
		t.Errorf("qty = %v, want the row's own 0.002", sent.Qty)
	}
	if sent.Side != domain.Buy || sent.Type != domain.Limit || sent.VenueOrderID != "V-1" {
		t.Errorf("amendment did not describe the order it is about: %+v", sent)
	}
}

// Some venues answer an amendment with the id and little else. What is recorded
// has to be filled in from what was sent, or a thin reply blanks the row.
func TestAThinAnswerIsFilledInFromWhatWasSent(t *testing.T) {
	_, h, acct, _, id := resting(t)
	acct.trader.orderAmended = domain.Order{VenueOrderID: ""}

	rec := amend(t, h, id.String(), map[string]any{"price": 48000.0, "qty": 0.003})
	says(t, rec, http.StatusOK, "")

	var body struct {
		Order struct {
			Price        float64 `json:"price"`
			Qty          float64 `json:"qty"`
			VenueOrderID string  `json:"venue_order_id"`
		} `json:"order"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("answer was not JSON: %q", rec.Body.String())
	}
	if body.Order.Price != 48000 || body.Order.Qty != 0.003 {
		t.Errorf("answered %v at %v, want 0.003 at 48000", body.Order.Qty, body.Order.Price)
	}
	if body.Order.VenueOrderID != "V-1" {
		t.Errorf("venue order id = %q, want the row's V-1", body.Order.VenueOrderID)
	}
}

// The ledger failing is worth a log line and nothing else: the amendment
// happened at the exchange, and saying otherwise would be a lie about an order
// that has already moved.
func TestAnAmendmentTheLedgerWillNotRecordStillHappened(t *testing.T) {
	_, h, _, led, id := resting(t)
	led.updateErr = errors.New("the database is down")
	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}), http.StatusOK, "")
}

func TestAmendingWakesTheReconciler(t *testing.T) {
	_, h, acct, _, id := resting(t)
	says(t, amend(t, h, id.String(), map[string]any{"price": 48000.0}), http.StatusOK, "")
	if acct.touched == 0 {
		t.Error("amending an order did not touch the account")
	}
}

// The shared lookups answer for this route too. Their own statuses are pinned
// beside handlePlaceOrder; what this checks is that they are reached at all.
func TestAmendCarriesTheLookupStatuses(t *testing.T) {
	_, h, _, _, _ := resting(t)
	for _, c := range []struct {
		name, id string
		code     int
		phrase   string
	}{
		{"an id that is not one", "%20", http.StatusBadRequest, "That is not a valid order."},
		{"one of ours we do not have", uuid.New().String(), http.StatusNotFound, "That order could not be found."},
		{"a venue id with no venue", "V-1", http.StatusBadRequest, "needs the exchange it is on"},
	} {
		t.Run(c.name, func(t *testing.T) {
			says(t, amend(t, h, c.id, map[string]any{"price": 1.0}), c.code, c.phrase)
		})
	}
}

// The one thing this handler answers differently after the split.
//
// The body used to be read after the position was looked up, so a malformed
// close on a market with nothing open answered "there is no open position".
// Parsing now comes first, which is the shape every other handler already has
// and which the split made unavoidable: the decode needs the request, the
// decision does not. Nothing is sent either way, and the new answer is about
// the thing that was actually wrong, at the cost of one fewer signed request
// for a call that was never going to work.
func TestAMalformedCloseIsRefusedBeforeTheVenueIsAsked(t *testing.T) {
	_, h, acct := desk(t) // no position anywhere

	r := localRequest("POST", "/api/positions/hyperliquid/ETHUSDT/close",
		strings.NewReader("{not json"))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Forwarded-For", "198.51.100.15")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)

	says(t, rec, http.StatusBadRequest, "could not read that close")
	if len(acct.trader.placeSeen) != 0 {
		t.Error("a close that would not parse still sent an order")
	}
}

// And a snapshot that names the market at zero is an answer, so the venue is
// not asked a second time.
func TestAPositionAtZeroDoesNotSendASignedRequest(t *testing.T) {
	_, h, acct := holding(t, 0)
	acct.trader.positions = []domain.Position{
		// If this were reached, the close would go out against it.
		{Symbol: "BTCUSDT", Side: domain.Buy, Qty: 0.02},
	}
	says(t, closeReq(t, h, "hyperliquid", "BTCUSDT", nil),
		http.StatusNotFound, "There is no open position in BTCUSDT.")
	if len(acct.trader.placeSeen) != 0 {
		t.Error("a position the snapshot says is flat was closed anyway")
	}
}

// Moving a stop entry withdraws it and places a new one under a new client id.
// The withdrawn one has to leave the account, not only the ledger: left there,
// it stayed on the tab as a second entry line after the move, and on Propr,
// where the daemon holds breakout entries itself, the reseat pass asked about
// it and re-armed it. On 2026-12-11 one fired at the level it had been moved
// away from.
func TestMovingAStopEntrySettlesTheOneWithdrawn(t *testing.T) {
	_, h, acct, led, id := restingOrder(t)
	row := led.byID[id]
	row.Type, row.Price, row.TriggerPrice = domain.Stop, 0, 52000
	led.byID[id] = row
	led.byCOID[row.ClientOrderID] = row
	acct.trader.placed = domain.Order{VenueOrderID: "V-2", Status: domain.StatusOpen}

	says(t, amend(t, h, id.String(), map[string]any{"trigger_price": 53000.0}), http.StatusOK, "")

	if len(acct.settled) != 1 {
		t.Fatalf("settled %+v, want the withdrawn stop", acct.settled)
	}
	if got := acct.settled[0]; got.VenueOrderID != "V-1" || got.Status != domain.StatusCanceled {
		t.Errorf("settled %+v, want V-1 cancelled", got)
	}
}

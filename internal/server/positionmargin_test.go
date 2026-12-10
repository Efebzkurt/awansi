package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// What handleAdjustMargin answers.
//
// Adding margin to a position, or taking it off, is the one thing this terminal
// sends to an exchange that is neither an order nor a setting: it moves money
// behind a live position and moves the liquidation price with it. So every
// sentence here is one somebody reads while holding that position, and the
// guards in front of the venue exist so that the common mistakes come back as
// sentences about the position rather than as a venue code.

// marginReq sends one margin change and returns what came back.
func marginReq(t *testing.T, h http.Handler, c caller, venue, symbol string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("encoding the request: %v", err)
	}
	r := localRequest("POST",
		"/api/positions/"+venue+"/"+symbol+"/margin", strings.NewReader(string(raw)))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("X-Forwarded-For", "198.51.100.23")
	if c.user != nil {
		r = asUser(r, *c.user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// walled is a desk holding one isolated position, with its own margin on it.
func walled(t *testing.T) (*Server, http.Handler, *fakeAccount) {
	t.Helper()
	s, h, acct := desk(t)
	pos := domain.Position{
		Symbol: "BTCUSDT", Side: domain.Buy, Qty: 0.01, Entry: 49000,
		MarginMode: domain.MarginIsolated, IsolatedWallet: 98, MarginUsed: 98,
	}
	acct.snap.Positions = []domain.Position{pos}
	acct.trader.positions = []domain.Position{pos}
	return s, h, acct
}

// The venue is never asked about a market this account is not in.
func TestAdjustingMarginOnNothingIsANotFound(t *testing.T) {
	_, h, acct := walled(t)
	acct.snap.Positions = nil
	acct.trader.positions = nil
	says(t, marginReq(t, h, member, "hyperliquid", "ETHUSDT", map[string]any{"amount": 25}),
		http.StatusNotFound, "There is no open position in ETHUSDT.")
	if acct.trader.marginMoved != 0 {
		t.Error("the venue was asked to move margin on a position that is not open")
	}
}

// A cross position has no margin of its own to change, and the refusal says
// which of the two modes this position is in rather than handing back a code.
func TestACrossPositionHasNoMarginOfItsOwnToChange(t *testing.T) {
	_, h, acct := walled(t)
	acct.snap.Positions = []domain.Position{{
		Symbol: "BTCUSDT", Side: domain.Buy, Qty: 0.01, Entry: 49000,
		MarginMode: domain.MarginCross,
	}}
	rec := marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": 25})
	says(t, rec, http.StatusConflict, "isolated")
	if !strings.Contains(rec.Body.String(), "BTCUSDT") {
		t.Errorf("refusal = %s, want the market named", rec.Body.String())
	}
	if acct.trader.marginMoved != 0 {
		t.Error("the venue was asked to move margin on a cross position")
	}
}

// An empty box parses to zero on the way here, and a signed request asking the
// exchange to move nothing is not worth sending.
//
// A field that is absent, or null, is the same nothing. A field carrying a word
// is not: that is a body this server cannot read, and it says so instead, which
// is the answer every other route gives it.
func TestAMarginChangeOfNothingIsRefusedHere(t *testing.T) {
	_, h, acct := walled(t)
	for _, amount := range []any{0, nil} {
		says(t, marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": amount}),
			http.StatusBadRequest, "amount of margin")
	}
	says(t, marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{}),
		http.StatusBadRequest, "amount of margin")
	says(t, marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": "forty"}),
		http.StatusBadRequest, "could not read that request")
	if acct.trader.marginMoved != 0 {
		t.Error("the venue was asked to move nothing")
	}
}

// The sign is the direction, and it is the only thing that carries it: the
// venue takes an unsigned amount and a type that says add or reduce.
func TestTheSignedAmountIsWhatReachesTheVenue(t *testing.T) {
	_, h, acct := walled(t)

	says(t, marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": 40}), http.StatusOK, "")
	if acct.trader.marginMoved != 40 {
		t.Errorf("added %v, want 40", acct.trader.marginMoved)
	}

	says(t, marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": -12.5}), http.StatusOK, "")
	if acct.trader.marginMoved != -12.5 {
		t.Errorf("removed %v, want -12.5", acct.trader.marginMoved)
	}
	if acct.trader.marginSymbol != "BTCUSDT" {
		t.Errorf("moved margin on %s, want BTCUSDT", acct.trader.marginSymbol)
	}
}

// The position as the venue holds it now, so the row that asked for the change
// can show the new margin and the new liquidation price at once rather than
// waiting for a frame about it.
func TestTheAnswerCarriesThePositionAsItStandsAfterwards(t *testing.T) {
	_, h, acct := walled(t)
	acct.trader.positions = []domain.Position{{
		Symbol: "BTCUSDT", Side: domain.Buy, Qty: 0.01, Entry: 49000,
		MarginMode: domain.MarginIsolated, IsolatedWallet: 138, LiquidationPx: 35200,
	}}

	rec := marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": 40})
	says(t, rec, http.StatusOK, "")

	var body struct {
		Position *domain.Position `json:"position"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("answer was not JSON: %q", rec.Body.String())
	}
	if body.Position == nil {
		t.Fatalf("no position came back: %s", rec.Body.String())
	}
	if body.Position.IsolatedWallet != 138 || body.Position.LiquidationPx != 35200 {
		t.Errorf("position = %+v, want the venue's figures after the change", body.Position)
	}
}

// A venue that refuses says why, in its own words, and the status is the one
// the browser shows rather than swallows.
func TestTheVenuesRefusalIsWhatTheReaderIsTold(t *testing.T) {
	_, h, acct := walled(t)
	acct.trader.marginMoveErr = errors.New(
		"hyperliquid would not take margin off BTCUSDT: Isolated balance insufficient.")

	says(t, marginReq(t, h, member, "hyperliquid", "BTCUSDT", map[string]any{"amount": -90}),
		http.StatusConflict, "Isolated balance insufficient.")
}

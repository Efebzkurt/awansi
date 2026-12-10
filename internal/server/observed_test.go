package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// observe sends one report of orders a tab saw end or fill.
func observe(t *testing.T, h http.Handler, c caller, orders ...map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(map[string]any{"orders": orders})
	r := localRequest("POST", "/api/account/hyperliquid/observed", strings.NewReader(string(raw)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Forwarded-For", "198.51.100.9")
	if c.user != nil {
		r = asUser(r, *c.user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

func restingEntry(led *fakeLedger, coid, oid string) store.OrderRow {
	row := store.OrderRow{ID: uuid.New(), Venue: domain.Hyperliquid, Symbol: "HYPEUSDC",
		ClientOrderID: coid, VenueOrderID: oid, Purpose: domain.PurposeEntry, Side: domain.Buy,
		Type: domain.Limit, Price: 63.33, Qty: 0.17, TakeProfit: 64.3, StopLoss: 62.7,
		Status: domain.StatusOpen}
	led.mu.Lock()
	led.byCOID[coid], led.byID[row.ID] = row, row
	led.mu.Unlock()
	return row
}

// A tab saw one of this terminal's entries fill. The account is asked to look
// at that order, by the id the tab knew it by, and the venue is what answers.
func TestATabsReportOfAFillIsLookedInto(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	restingEntry(led, "c-1", "614944336451")
	acct.trader.orderStatus = domain.Order{VenueOrderID: "614944336451", Status: domain.StatusFilled, FilledQty: 0.17}

	rec := observe(t, h, member, map[string]string{"venue_order_id": "614944336451"})
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if len(acct.observed) != 1 || acct.observed[0].ClientOrderID != "c-1" {
		t.Errorf("observed %+v, want the entry on file", acct.observed)
	}

	// The same order reported again a moment later, as a moved order that then
	// fills is, is asked about again once the moment has passed: the second
	// report is the fill, and dropping it left the bracket to the entry
	// watcher, live on 2026-11-24.
	start := time.Now()
	observe(t, h, member, map[string]string{"coid": "c-1"})
	if len(acct.observed) != 2 {
		t.Errorf("asked %d times, want the second report asked about too", len(acct.observed))
	}
	if time.Since(start) < time.Second {
		t.Error("the second question was not held back to the end of the pause")
	}
}

// The tab sees every order on the account, including ones placed in the
// venue's own app and ones the ledger settled long ago. Neither is asked about.
func TestOrdersWithNothingToLearnAreNotAskedAbout(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	done := restingEntry(led, "c-done", "1")
	done.Status, done.TakeProfit, done.StopLoss = domain.StatusCanceled, 0, 0
	led.mu.Lock()
	led.byCOID["c-done"], led.byID[done.ID] = done, done
	led.mu.Unlock()

	rec := observe(t, h, member,
		map[string]string{"venue_order_id": "999", "coid": "not-ours"},
		map[string]string{"venue_order_id": "1"})
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if len(acct.observed) != 0 {
		t.Errorf("asked about %+v, want nothing", acct.observed)
	}
}

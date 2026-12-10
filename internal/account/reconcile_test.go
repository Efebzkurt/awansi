package account

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// "The exchange has never heard of this order" is the one answer that lets a
// row leave `submitting` without anything being resent. Everything else has to
// leave it alone, because the alternative, treating a timeout as a rejection,
// would mark an order dead while it rests on the book.
func TestIsNotFound(t *testing.T) {
	found := []string{
		"hyperliquid: fetching order: Order does not exist.",
		"hyperliquid: order not found",
		"unknown order sent.",
		// Hyperliquid's order lookup for an id it has never seen, its
		// "unknownOid" as the trader words it.
		"hyperliquid: order not found",
	}
	for _, msg := range found {
		if !isNotFound(errors.New(msg)) {
			t.Errorf("isNotFound(%q) = false, want true", msg)
		}
	}

	other := []string{
		"hyperliquid: context deadline exceeded",
		"hyperliquid: too many requests",
		"connection reset by peer",
		"429 Too Many Requests",
		// Hyperliquid refusing a cancel, which covers an order that filled:
		// settling on it would close a filled order as cancelled.
		`hyperliquid: cancelling 5: hyperliquid {"status":"ok","response":{"type":"cancel","data":{"statuses":[{"error":"Order was never placed, already canceled, or filled. asset=0"}]}}}`,
	}
	for _, msg := range other {
		if isNotFound(errors.New(msg)) {
			t.Errorf("isNotFound(%q) = true; a transient failure must not settle an order", msg)
		}
	}

	if isNotFound(nil) {
		t.Error("isNotFound(nil) = true")
	}
}

// A key the venue refuses is a state the user has to be told about. A request
// the venue refuses is not.
func TestCredentialFailure(t *testing.T) {
	bad := []string{
		"hyperliquid: Invalid API key",
		"hyperliquid: signature mismatch",
		"401 Unauthorized",
		"this IP address is not whitelisted",
	}
	for _, msg := range bad {
		if _, ok := credentialFailure(errors.New(msg)); !ok {
			t.Errorf("credentialFailure(%q) = false, want true", msg)
		}
	}

	fine := []string{
		"hyperliquid: context deadline exceeded",
		"hyperliquid: order does not exist",
		"hyperliquid: qty is too small",
		"429 too many requests",
	}
	for _, msg := range fine {
		if _, ok := credentialFailure(errors.New(msg)); ok {
			t.Errorf("credentialFailure(%q) = true; this is one request failing, not a broken key", msg)
		}
	}

	if _, ok := credentialFailure(nil); ok {
		t.Error("credentialFailure(nil) = true")
	}
}

// The note that reaches the user is one line, bounded. Venue errors arrive with
// whole JSON payloads in them and the exchange list has one row to say it in.
func TestFirstLineIsBounded(t *testing.T) {
	long := "first line, which is the useful one\n" + string(make([]byte, 500))
	got := firstLine(long)
	if got != "first line, which is the useful one" {
		t.Fatalf("firstLine kept more than the first line: %q", got)
	}
	if n := len(firstLine(string(make([]byte, 500)))); n > 250 {
		t.Fatalf("firstLine returned %d bytes, want it truncated", n)
	}
}

// What the venue no longer lists is finished, unless we only heard about it
// after the venue was asked.
//
// The race is the point of the test. Reconciliation and order placement run on
// different goroutines, so an order can enter the map while OpenOrders is still
// in flight; that answer was composed before the order existed and cannot be
// evidence that it is gone. Getting this wrong takes an order the user has just
// placed, and can see on the exchange, off their chart.
func TestOrdersGone(t *testing.T) {
	const asked = 1_000

	held := map[string]domain.Order{
		"still-there": {VenueOrderID: "still-there", Symbol: "BTCUSDT", AtMS: asked - 500},
		"withdrawn": {VenueOrderID: "withdrawn", Symbol: "BTCUSDT", AtMS: asked - 500,
			Status: domain.StatusOpen},
		// Placed while the request was in flight.
		"just-placed": {VenueOrderID: "just-placed", Symbol: "BTCUSDT", AtMS: asked + 1},
		// On a market this pass never asked about, so this answer says nothing
		// about it. Asking without a symbol is what once returned an empty list
		// and cancelled every order on the account; nothing outside the
		// markets actually queried may be judged by the result.
		"other-market": {VenueOrderID: "other-market", Symbol: "ETHUSDT", AtMS: asked - 500,
			Status: domain.StatusOpen},
	}
	seen := map[string]bool{"still-there": true}
	covered := map[domain.Symbol]bool{"BTCUSDT": true}

	gone := ordersGone(held, seen, covered, asked)

	if len(gone) != 1 {
		t.Fatalf("gone = %d orders, want 1: %+v", len(gone), gone)
	}
	if gone[0].VenueOrderID != "withdrawn" {
		t.Errorf("gone = %q, want the one the venue stopped listing", gone[0].VenueOrderID)
	}
	if gone[0].Status != domain.StatusCanceled {
		t.Errorf("status = %q, want canceled, a fill needs an execution behind it",
			gone[0].Status)
	}
	// The one still on the book must not have been touched.
	if held["withdrawn"].Status != domain.StatusOpen {
		t.Error("ordersGone mutated the map it was given")
	}
}

// An order with no venue id yet is held under ours, so that is what it must be
// matched on, otherwise every pass would declare it gone and cancel it.
func TestOrderKeyFallsBackToOurs(t *testing.T) {
	if got := orderKey(domain.Order{VenueOrderID: "v1", ClientOrderID: "c1"}); got != "v1" {
		t.Errorf("orderKey = %q, want the venue's id when it has one", got)
	}
	if got := orderKey(domain.Order{ClientOrderID: "c1"}); got != "c1" {
		t.Errorf("orderKey = %q, want ours when the venue has not answered yet", got)
	}
}

// Which markets a reconcile pass asks the venue about.
//
// Everything the reconciler can repair, it repairs on a market that made this
// list. A market left off is a market whose orders are whatever the last
// websocket frame said they were, for as long as the account stays open, so
// the interesting cases are all about what gets on the list, not what it does
// with them.

// The live map is the obvious source: what this process is holding.
func TestTheMarketsBeingHeldAreAskedAbout(t *testing.T) {
	a, _ := standing(t)
	a.orders = map[string]domain.Order{
		"V-1": order(domain.Order{VenueOrderID: "V-1"}),
	}
	a.positions = map[domain.Symbol]domain.Position{"ETHUSDT": {Symbol: "ETHUSDT"}}

	got := symbolSet(a.symbolsOfInterest(context.Background()))
	for _, want := range []domain.Symbol{"BTCUSDT", "ETHUSDT"} {
		if !got[want] {
			t.Errorf("%s was not asked about", want)
		}
	}
}

// The ledger's own live rows, which outlive this process. An order placed
// before a restart is on nobody's map and is still resting at the exchange.
func TestTheLedgersLiveRowsAreAskedAbout(t *testing.T) {
	a, led := standing(t)
	led.live = []store.OrderRow{
		{Venue: domain.Hyperliquid, Symbol: "SOLUSDT"},
		{Venue: domain.Hyperliquid, Symbol: ""},
	}

	got := symbolSet(a.symbolsOfInterest(context.Background()))
	if !got["SOLUSDT"] {
		t.Error("a live ledger row's market was not asked about")
	}
	if got[""] {
		t.Error("a row with no market was asked about")
	}
}

// The one that matters, and the reason recently-traded markets are on the list
// at all: a row the ledger closed in error is not live, so it can never put its
// own market back. Without this the order it names stays invisible for as long
// as the account is open, which is what happened to a limit sell on BTCUSDT
// on 2026-09-03.
func TestAMarketTheLedgerIsWrongAboutIsStillAskedAbout(t *testing.T) {
	a, led := standing(t)
	led.live = nil // the ledger believes nothing is open
	led.recent = []store.OrderRow{{Venue: domain.Hyperliquid, Symbol: "BTCUSDT",
		Status: domain.StatusCanceled}}

	if !symbolSet(a.symbolsOfInterest(context.Background()))["BTCUSDT"] {
		t.Error("a market the ledger has written off is never asked about again")
	}
}

// Capped, because this is one signed request per market on an IP the whole box
// shares. The rest arrive on the next pass; nothing is closed on a market that
// was not asked about, so the only cost of the cap is latency.
func TestOnePassAsksAboutABoundedNumberOfMarkets(t *testing.T) {
	a, led := standing(t)
	for i := 0; i < symbolsPerPass*3; i++ {
		led.recent = append(led.recent, store.OrderRow{
			Venue: domain.Hyperliquid, Symbol: domain.Symbol(fmt.Sprintf("SYM%dUSDT", i)),
		})
	}

	if got := len(a.symbolsOfInterest(context.Background())); got != symbolsPerPass {
		t.Errorf("asked about %d markets, want the cap of %d", got, symbolsPerPass)
	}
}

// One market named by all three sources is one request.
func TestAMarketNamedTwiceIsAskedAboutOnce(t *testing.T) {
	a, led := standing(t)
	a.orders = map[string]domain.Order{"V-1": order(domain.Order{VenueOrderID: "V-1"})}
	a.positions = map[domain.Symbol]domain.Position{"BTCUSDT": {Symbol: "BTCUSDT"}}
	led.live = []store.OrderRow{{Venue: domain.Hyperliquid, Symbol: "BTCUSDT"}}
	led.recent = []store.OrderRow{{Venue: domain.Hyperliquid, Symbol: "BTCUSDT"}}

	if got := a.symbolsOfInterest(context.Background()); len(got) != 1 {
		t.Errorf("asked about %v, want BTCUSDT once", got)
	}
}

func symbolSet(syms []domain.Symbol) map[domain.Symbol]bool {
	out := make(map[domain.Symbol]bool, len(syms))
	for _, s := range syms {
		out[s] = true
	}
	return out
}

// Which ledger rows a pass will even consider closing.
//
// settleLedgerAgainst is the repair for a row this daemon can never fix any
// other way: an order cancelled from the exchange's own app while the daemon
// was down is recorded open forever, because the event that would have closed
// it was delivered to nobody. It closes rows the venue has stopped listing,
// and closing one that is still resting is the worst thing this ledger can say,
// because the user reads "cancelled" and stops watching a position they have.
//
// So there are five guards in front of it, and these pin all five. The trader
// is nil in this fixture, which is the assertion: every row below has to be
// filtered out before anything asks the venue about it, and a row that got
// through would dereference nil rather than quietly pass.
func TestWhichRowsAPassWillNotEvenAskAbout(t *testing.T) {
	long := time.Now().Add(-time.Hour)

	base := store.OrderRow{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", VenueOrderID: "V-1",
		Status: domain.StatusOpen, SubmittedAt: long,
	}
	with := func(f func(*store.OrderRow)) store.OrderRow {
		row := base
		f(&row)
		return row
	}

	for _, c := range []struct {
		why string
		row store.OrderRow
	}{
		// Submitting and unknown have no answer yet, and absence from the book
		// is exactly what they are expected to look like. They are
		// reconcileOrders' business.
		{"an order still submitting", with(func(r *store.OrderRow) { r.Status = domain.StatusSubmitting })},
		{"an order whose fate is unknown", with(func(r *store.OrderRow) { r.Status = domain.StatusUnknown })},

		// A row with no exchange id cannot be looked for in an answer that is
		// keyed by one.
		{"an order with no exchange id", with(func(r *store.OrderRow) { r.VenueOrderID = "" })},

		// A market nobody asked about cannot have answered. Without this, a
		// capped pass would close every order on every market it did not have
		// room to ask about.
		{"a market this pass did not ask about",
			with(func(r *store.OrderRow) { r.Symbol = "ETHUSDT" })},

		// Written since the question was asked. The grace covers the gap
		// between our insert and the venue's acknowledgement, and without it
		// every order placed during a pass is closed by that pass.
		{"an order younger than the grace",
			with(func(r *store.OrderRow) { r.SubmittedAt = time.Now() })},
	} {
		t.Run(c.why, func(t *testing.T) {
			a, led := standing(t)
			led.live = []store.OrderRow{c.row}

			a.settleLedgerAgainst(context.Background(),
				map[string]bool{},
				map[domain.Symbol]bool{"BTCUSDT": true},
				time.Now().UnixMilli())

			if got := len(led.recorded()); got != 0 {
				t.Errorf("recorded %d updates for a row it should not have asked about", got)
			}
		})
	}

	// And the row the venue did list is left alone for the plainest reason:
	// it is still there.
	t.Run("an order the venue is still listing", func(t *testing.T) {
		a, led := standing(t)
		led.live = []store.OrderRow{base}

		a.settleLedgerAgainst(context.Background(),
			map[string]bool{"V-1": true},
			map[domain.Symbol]bool{"BTCUSDT": true},
			time.Now().UnixMilli())

		if got := len(led.recorded()); got != 0 {
			t.Errorf("recorded %d updates for an order the venue listed", got)
		}
	})
}

// A ledger that will not answer stops the pass rather than closing everything
// it cannot see.
func TestALedgerThatWillNotAnswerClosesNothing(t *testing.T) {
	a, led := standing(t)
	led.liveErr = errors.New("the database is down")

	a.settleLedgerAgainst(context.Background(), map[string]bool{},
		map[domain.Symbol]bool{"BTCUSDT": true}, time.Now().UnixMilli())

	if got := len(led.recorded()); got != 0 {
		t.Errorf("recorded %d updates without being able to read the ledger", got)
	}
}

// One answer, for both places that need it.
//
// It reads the venue's words about an order. Both directions of a wrong answer
// here are bad and they are not equally bad. Failing to recognise a real "no
// such order" leaves a phantom order on the chart until the next pass finds it,
// annoying, self-correcting. Recognising one that was not said settles an
// order that is resting on the book, and the terminal then shows nothing where
// there is a live position waiting to open. So every case below is written
// from that side.
func TestWhatCountsAsTheVenueDisowningAnOrder(t *testing.T) {
	for _, msg := range []string{
		"hyperliquid: order not found",
		"hyperliquid: unknown order",
		"hyperliquid: fetching order 8801: order does not exist",
	} {
		if !isNotFound(errors.New(msg)) {
			t.Errorf("isNotFound(%q) = false, want true", msg)
		}
	}

	// Hyperliquid's refusal of a cancel says three things at once, and one of
	// them is an order that filled. It proves nothing either way.
	if isNotFound(errors.New("hyperliquid: Order was never placed, already canceled, or filled.")) {
		t.Error("a cancel refused for an order that may have filled was read as gone")
	}

	// Phrases about something other than this order: a 404 from something in
	// front of the exchange, and a venue that has never heard of the market.
	for _, msg := range []string{
		"hyperliquid: 404 Not Found",
		"hyperliquid: instrument does not exist",
		"hyperliquid: symbol not found",
		"cloudflare: 404 page not found",
	} {
		if isNotFound(errors.New(msg)) {
			t.Errorf("isNotFound(%q) = true, this settles an order on somebody "+
				"else's 404", msg)
		}
	}

	// Not knowing is a reason to wait, never a reason to declare.
	for _, msg := range []string{
		"hyperliquid: context deadline exceeded",
		"hyperliquid: too many requests",
		"hyperliquid: signature is invalid",
		"connection reset by peer",
		"429 Too Many Requests",
		"",
	} {
		if isNotFound(errors.New(msg)) {
			t.Errorf("%q was read as the venue disowning an order", msg)
		}
	}
	if isNotFound(nil) {
		t.Error("no error at all was read as the venue disowning an order")
	}
}

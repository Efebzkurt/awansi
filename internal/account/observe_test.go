package account

import (
	"context"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// observingTrader answers orderStatus for one order with what it is told.
type observingTrader struct {
	protectingTrader
	status domain.Order
	asked  []string
}

func (o *observingTrader) Order(_ context.Context, _ domain.Symbol, venueOrderID, _ string) (domain.Order, error) {
	o.asked = append(o.asked, venueOrderID)
	return o.status, nil
}

// The browser saw an entry fill and said so. The daemon asks the venue about
// that order, and what the venue says is what is recorded: the bracket the
// entry carries is placed from the ledger row, once.
func TestAnObservedFillIsAskedAboutAndProtected(t *testing.T) {
	a, led, _ := guarded(t)
	tr := &observingTrader{protectingTrader: protectingTrader{positions: []domain.Position{
		{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Side: domain.Buy, Qty: 0.17, Entry: 63.27},
	}}}
	a.trader = tr
	row := armedEntry(led, 0, domain.StatusOpen)
	tr.status = domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Side: domain.Buy,
		VenueOrderID: "V-1", ClientOrderID: "C-1", Purpose: domain.PurposeEntry,
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}

	got, err := a.Observe(context.Background(), row)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.StatusFilled || len(tr.asked) != 1 || tr.asked[0] != "V-1" {
		t.Fatalf("observed %+v after asking %v", got, tr.asked)
	}
	if p := tr.placed(); len(p) != 1 || p[0].StopLoss != 62.75 {
		t.Errorf("brackets placed %+v, want the one on file", p)
	}

	// Told again, the venue is asked again, and the claim keeps it to one.
	if _, err := a.Observe(context.Background(), row); err != nil {
		t.Fatal(err)
	}
	if p := tr.placed(); len(p) != 1 {
		t.Errorf("%d brackets after the same fill was observed twice, want 1", len(p))
	}
}

// What the browser says is a hint about when to look. An order it reports as
// ended that the venue says is still resting is left resting.
func TestAnObservedOrderIsWhatTheVenueSays(t *testing.T) {
	a, led, _ := guarded(t)
	tr := &observingTrader{}
	a.trader = tr
	row := armedEntry(led, 0, domain.StatusOpen)
	tr.status = domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		ClientOrderID: "C-1", Purpose: domain.PurposeEntry, Qty: 0.17, Status: domain.StatusOpen}

	if _, err := a.Observe(context.Background(), row); err != nil {
		t.Fatal(err)
	}
	led.mu.Lock()
	st := led.rows["V-1"].Status
	led.mu.Unlock()
	if st != domain.StatusOpen {
		t.Errorf("row is %s, want still open", st)
	}
	if p := tr.placed(); len(p) != 0 {
		t.Errorf("a resting entry was bracketed: %+v", p)
	}
}

// Hyperliquid answers a target or a stop with "waiting for trigger" and no id.
// The daemon's socket used to fill the id in; without it the legs sat in the
// ledger unnamed, live on 2026-11-24, and a leg that cannot be named at the
// venue cannot be cancelled by its row. Each is asked for by its client id.
func TestBracketLegsWithNoIDAreReadBack(t *testing.T) {
	a, led, _ := guarded(t)
	tr := &observingTrader{protectingTrader: protectingTrader{unnamed: true, positions: []domain.Position{
		{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Side: domain.Buy, Qty: 0.17, Entry: 63.27},
	}}}
	tr.status = domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "615043107867",
		Status: domain.StatusOpen, Purpose: domain.PurposeTP}
	a.trader = tr
	row := armedEntry(led, 0.17, domain.StatusFilled)

	a.ProtectEntry(context.Background(), row)
	if len(tr.placed()) != 1 {
		t.Fatalf("placed %d brackets, want 1", len(tr.placed()))
	}
	if len(tr.asked) != 2 {
		t.Errorf("asked the venue %d times for legs that came back with no id, want once each", len(tr.asked))
	}
}

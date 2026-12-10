package account

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// protectingTrader is a venue that only knows how to place a bracket.
//
// Everything else is the embedded nil interface, so a test that wanders onto a
// call it did not mean to make panics and says which one.
type protectingTrader struct {
	exchange.Trader

	mu         sync.Mutex
	protects   []domain.Protection
	positions  []domain.Position
	protectErr error
	// unnamed answers the bracket the way Hyperliquid does for trigger
	// orders: waiting for trigger, with no id.
	unnamed bool
}

func (p *protectingTrader) Protect(_ context.Context, pr domain.Protection) ([]domain.Order, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.protectErr != nil {
		return nil, p.protectErr
	}
	p.protects = append(p.protects, pr)
	if p.unnamed {
		return []domain.Order{
			{Venue: domain.Hyperliquid, Symbol: pr.Symbol, Purpose: domain.PurposeTP, Status: domain.StatusOpen, ReduceOnly: true, ClientOrderID: "c-tp"},
			{Venue: domain.Hyperliquid, Symbol: pr.Symbol, Purpose: domain.PurposeSL, Status: domain.StatusOpen, ReduceOnly: true, ClientOrderID: "c-sl"},
		}, nil
	}
	return []domain.Order{
		{Venue: domain.Hyperliquid, Symbol: pr.Symbol, Purpose: domain.PurposeTP, Status: domain.StatusOpen, ReduceOnly: true, VenueOrderID: "L-TP"},
		{Venue: domain.Hyperliquid, Symbol: pr.Symbol, Purpose: domain.PurposeSL, Status: domain.StatusOpen, ReduceOnly: true, VenueOrderID: "L-SL"},
	}, nil
}

func (p *protectingTrader) Positions(context.Context) ([]domain.Position, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]domain.Position(nil), p.positions...), nil
}

func (p *protectingTrader) placed() []domain.Protection {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]domain.Protection(nil), p.protects...)
}

// guarded is an account with a ledger and a venue that can place brackets.
func guarded(t *testing.T) (*Account, *recordingLedger, *protectingTrader) {
	t.Helper()
	led := newRecordingLedger()
	tr := &protectingTrader{positions: []domain.Position{
		{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Side: domain.Buy, Qty: 0.17, Entry: 63.27},
	}}
	a := newAccount(
		Key{UserID: uuid.New(), Venue: domain.Hyperliquid},
		tr, led,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	a.reads = nil // no history reads in these tests
	return a, led, tr
}

// armedEntry is a resting limit entry on file with its target and stop.
func armedEntry(led *recordingLedger, filled float64, status domain.OrderStatus) store.OrderRow {
	row := store.OrderRow{
		ID: uuid.New(), Venue: domain.Hyperliquid, Symbol: "HYPEUSDC",
		VenueOrderID: "V-1", ClientOrderID: "C-1",
		Purpose: domain.PurposeEntry, Side: domain.Buy, Type: domain.Limit,
		Price: 63.27, Qty: 0.17, FilledQty: filled, Status: status,
		TakeProfit: 64.4, StopLoss: 62.75,
	}
	led.mu.Lock()
	led.rows[row.VenueOrderID] = row
	led.mu.Unlock()
	return row
}

// Hyperliquid's orderUpdates frame is thin: an id, a size, a status, and no
// purpose. The ledger row knows the order was an entry carrying a bracket, and
// that is what decides. Deciding from the frame, a resting entry that filled
// while a tab was open was never protected: the row was marked filled, left
// every repair path, and the position stayed without its stop.
func TestAStreamedFillWithNoPurposeIsProtectedFromTheLedgerRow(t *testing.T) {
	a, led, tr := guarded(t)
	armedEntry(led, 0.17, domain.StatusFilled)

	// Exactly what OrderUpdate.Domain produces: no purpose, no prices.
	filled := domain.Order{
		Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Side: domain.Buy,
		VenueOrderID: "V-1", ClientOrderID: "C-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled,
	}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})

	got := tr.placed()
	if len(got) != 1 {
		t.Fatalf("placed %d brackets for a filled entry carrying one, want 1", len(got))
	}
	if got[0].TakeProfit != 64.4 || got[0].StopLoss != 62.75 || got[0].Qty != 0.17 || got[0].Side != domain.Buy {
		t.Errorf("bracket = %+v, want the target, stop, size and side on file", got[0])
	}
}

// The trade can reach the daemon before the order that made it. Either way
// round, one bracket.
func TestAFillBeforeItsOrderStillPlacesOneBracket(t *testing.T) {
	a, led, tr := guarded(t)
	armedEntry(led, 0.17, domain.StatusFilled)

	f := domain.Fill{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		VenueTradeID: "T-1", Side: domain.Buy, Qty: 0.17, Price: 63.27}
	a.handle(domain.AccountEvent{Kind: domain.AccountFill, Fill: &f})

	filled := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})

	if n := len(tr.placed()); n != 1 {
		t.Fatalf("placed %d brackets, want 1", n)
	}
}

// The first part of a fill is protected, and the rest arriving does not place
// a second bracket: the legs cover the whole position.
func TestAPartlyFilledEntryIsProtectedOnce(t *testing.T) {
	a, led, tr := guarded(t)
	armedEntry(led, 0.05, domain.StatusPartial)

	part := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Purpose: domain.PurposeEntry, Qty: 0.17, FilledQty: 0.05, Status: domain.StatusPartial}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &part})
	if n := len(tr.placed()); n != 1 {
		t.Fatalf("a part-filled entry placed %d brackets, want 1", n)
	}

	rest := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &rest})
	if n := len(tr.placed()); n != 1 {
		t.Errorf("the rest of the fill placed another bracket: %d in all, want 1", n)
	}
}

// Two accounts over the same ledger, standing for two processes or a sweep
// beside a tab, both hear the fill. One bracket.
func TestTheClaimHoldsAcrossAccounts(t *testing.T) {
	a, led, tr := guarded(t)
	b := newAccount(a.key, tr, led, slog.New(slog.NewTextHandler(io.Discard, nil)))
	b.reads = nil
	armedEntry(led, 0.17, domain.StatusFilled)

	filled := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})
	b.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})

	if n := len(tr.placed()); n != 1 {
		t.Fatalf("two accounts placed %d brackets, want 1", n)
	}
}

// A refused bracket gives its claim back, so the next pass tries again, and
// tells the tab, because the position is open without its stop.
func TestARefusedBracketIsRetriedAndAnnounced(t *testing.T) {
	a, led, tr := guarded(t)
	armedEntry(led, 0.17, domain.StatusFilled)
	tr.protectErr = errors.New("the venue said no")

	ch, stop := a.Subscribe(8)
	defer stop()

	filled := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})

	gotNotice := false
	for len(ch) > 0 {
		if e := <-ch; e.Kind == domain.AccountNotice && e.Notice != nil && e.Notice.Level == "error" {
			gotNotice = true
		}
	}
	if !gotNotice {
		t.Error("a refused bracket was not announced, so nobody knows the position has no stop")
	}

	// The next reconcile pass finds it still waiting and places it.
	tr.mu.Lock()
	tr.protectErr = nil
	tr.mu.Unlock()
	a.protectWaiting(context.Background())
	if n := len(tr.placed()); n != 1 {
		t.Errorf("after the refusal the next pass placed %d brackets, want 1", n)
	}
}

// The legs placed on a fill are written down as the entry's children. They
// were sent to the ledger as updates to rows that did not exist, so the record
// had an entry with a plan and no orders carrying it out.
func TestTheLegsPlacedOnAFillAreRecordedAsTheEntrysChildren(t *testing.T) {
	a, led, _ := guarded(t)
	row := armedEntry(led, 0.17, domain.StatusFilled)

	filled := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})

	led.mu.Lock()
	defer led.mu.Unlock()
	if len(led.claimed) != 2 {
		t.Fatalf("recorded %d legs, want the target and the stop", len(led.claimed))
	}
	for _, l := range led.claimed {
		if l.ParentID == nil || *l.ParentID != row.ID || !l.ReduceOnly || l.ClientOrderID == "" || l.VenueOrderID == "" {
			t.Errorf("leg %+v is not recorded as a reduce-only child of the entry with its ids", l)
		}
	}
}

// An entry whose position is already gone wants no bracket: a reduce-only
// stop for a position that is not there is refused, or worse, sits waiting.
func TestNothingOpenMeansNoBracket(t *testing.T) {
	a, led, tr := guarded(t)
	tr.positions = nil
	armedEntry(led, 0.17, domain.StatusFilled)

	filled := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", VenueOrderID: "V-1",
		Qty: 0.17, FilledQty: 0.17, Status: domain.StatusFilled}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &filled})

	if n := len(tr.placed()); n != 0 {
		t.Errorf("placed %d brackets with nothing open, want 0", n)
	}
}

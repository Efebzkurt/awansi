package store

import (
	"context"
	"sync"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

func claimEntry(t *testing.T, s *Store, uid uuid.UUID, coid, voID string, status domain.OrderStatus) OrderRow {
	t.Helper()
	row, created, err := s.ClaimOrder(context.Background(), OrderRow{
		UserID: uid, Venue: domain.Hyperliquid, Symbol: "HYPEUSDC",
		ClientOrderID: coid, VenueOrderID: voID, Purpose: domain.PurposeEntry,
		Side: domain.Buy, Type: domain.Limit, Price: 63.27, Qty: 0.17,
		TakeProfit: 64.4, StopLoss: 62.75, Status: status,
	})
	if err != nil || !created {
		t.Fatalf("claim %s: created=%v err=%v", coid, created, err)
	}
	return row
}

// One bracket per entry, however many callers race for it.
func TestOnlyOneCallerClaimsAnEntrysBracket(t *testing.T) {
	s, uid := testStore(t)
	row := claimEntry(t, s, uid, "c-claim", "v-claim", domain.StatusOpen)
	ctx := context.Background()

	var mu sync.Mutex
	won := 0
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := s.ClaimProtection(ctx, row.ID)
			if err != nil {
				t.Error(err)
			}
			if ok {
				mu.Lock()
				won++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if won != 1 {
		t.Fatalf("%d callers claimed the bracket, want 1", won)
	}

	if err := s.ReleaseProtection(ctx, row.ID); err != nil {
		t.Fatal(err)
	}
	if ok, _ := s.ClaimProtection(ctx, row.ID); !ok {
		t.Error("a released claim could not be taken again, so a failed bracket is never retried")
	}
}

// Hyperliquid's modify: the resting order now has a new venue id and the same
// client id, and the old id's cancel arrives afterwards. It must not end the
// row the replacement lives in.
func TestAnEndingUnderAnOldVenueIDLeavesTheReplacementResting(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	row := claimEntry(t, s, uid, "c-mod", "v-new", domain.StatusOpen)

	if err := s.ApplyOrderUpdate(ctx, uid, domain.Order{
		Venue: domain.Hyperliquid, VenueOrderID: "v-old", ClientOrderID: "c-mod",
		Status: domain.StatusCanceled,
	}, nil); err != nil {
		t.Fatal(err)
	}
	got, err := s.Order(ctx, uid, row.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.StatusOpen {
		t.Errorf("status = %s, want open: the old id's cancel ended the order that replaced it", got.Status)
	}
}

// A row the venue has not given an id yet is still matched by ours, ending
// included: a market order can fill before anything else is heard about it.
func TestAnEndingIsStillMatchedByClientIDBeforeTheVenueIDIsKnown(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	row := claimEntry(t, s, uid, "c-fresh", "", domain.StatusSubmitting)

	if err := s.ApplyOrderUpdate(ctx, uid, domain.Order{
		Venue: domain.Hyperliquid, VenueOrderID: "v-fresh", ClientOrderID: "c-fresh",
		FilledQty: 0.17, Status: domain.StatusFilled,
	}, nil); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Order(ctx, uid, row.ID)
	if got.Status != domain.StatusFilled || got.VenueOrderID != "v-fresh" {
		t.Errorf("row = %s %q, want filled under v-fresh", got.Status, got.VenueOrderID)
	}
}

// The sweep reads only accounts with something it can settle: an outcome the
// ledger does not know, or a fill still waiting for its bracket. A resting
// entry is not one: its bracket waits on the price, which package armed
// watches, and reading the whole account every five minutes for it spent the
// server IP's weight on an order that was still resting.
func TestLiveOrderAccountsListsOnlyAccountsWithSomethingInFlight(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	if _, err := s.DB.ExecContext(ctx,
		`INSERT INTO exchange_credentials (user_id, venue, key_version, salt, wrapped_dek, secret_ct, status)
		 VALUES ($1, 'hyperliquid', 1, '\x00', '\x00', '\x00', 'ok')`, uid); err != nil {
		t.Fatal(err)
	}

	has := func() bool {
		keys, err := s.LiveOrderAccounts(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for _, k := range keys {
			if k.UserID == uid && k.Venue == domain.Hyperliquid {
				return true
			}
		}
		return false
	}
	armed := func() int {
		rows, err := s.ArmedEntries(ctx)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, r := range rows {
			if r.UserID == uid {
				n++
			}
		}
		return n
	}

	if has() {
		t.Fatal("an account with no orders is listed")
	}
	row := claimEntry(t, s, uid, "c-live", "v-live", domain.StatusOpen)
	if has() {
		t.Fatal("an account whose only order is resting is read on the sweep")
	}
	if armed() != 1 {
		t.Fatal("a resting entry with a bracket planned is not watched")
	}

	// Sent, answer never came: the sweep settles it.
	claimEntry(t, s, uid, "c-unknown", "", domain.StatusUnknown)
	if !has() {
		t.Fatal("an account with an order of unknown outcome is not listed")
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE orders SET status = 'rejected' WHERE client_order_id = 'c-unknown'`); err != nil {
		t.Fatal(err)
	}

	// Filled, bracket not yet placed: still something to do, and no longer
	// a price to watch.
	if err := s.ApplyOrderUpdate(ctx, uid, domain.Order{
		Venue: domain.Hyperliquid, VenueOrderID: "v-live", FilledQty: 0.17, Status: domain.StatusFilled,
	}, nil); err != nil {
		t.Fatal(err)
	}
	if !has() {
		t.Fatal("a filled entry still waiting for its bracket is not listed")
	}
	if armed() != 0 {
		t.Error("a filled entry is still watched against the price")
	}

	if ok, _ := s.ClaimProtection(ctx, row.ID); !ok {
		t.Fatal("claim failed")
	}
	if has() {
		t.Error("an account whose every order is settled and protected is still listed")
	}
}

// An order kept by the daemon until its level (a breakout entry on Propr) rests
// under an id of the daemon's own, and goes in as a market order under the
// venue's. The row is handed over by an update that has not finished, under
// the new id, and the fill then ends it there: the ending alone, arriving
// under a new id, is held off by the guard above.
func TestAHeldOrderIsHandedOverThenFilled(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	row := claimEntry(t, s, uid, "c-held", "held:b:65000:0.001:c-held", domain.StatusOpen)

	for _, o := range []domain.Order{
		{VenueOrderID: "urn:prp-order:M", ClientOrderID: "c-held", FilledQty: 0.001, Status: domain.StatusPartial},
		{VenueOrderID: "urn:prp-order:M", ClientOrderID: "c-held", FilledQty: 0.001, AvgPrice: 65010, Status: domain.StatusFilled},
	} {
		o.Venue = row.Venue
		if err := s.ApplyOrderUpdate(ctx, uid, o, nil); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.Order(ctx, uid, row.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.StatusFilled || got.VenueOrderID != "urn:prp-order:M" {
		t.Errorf("row = %s %q, want filled under the market order's id", got.Status, got.VenueOrderID)
	}
}

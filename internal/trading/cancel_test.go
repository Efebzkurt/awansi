package trading

import (
	"context"
	"testing"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
)

// A Propr breakout entry is held by the daemon and never reaches Propr, so
// nothing but the cancel itself can say it ended. Its cancel answered "Order
// Cancelled" and wrote the ledger, and the stop stayed in the account's
// orders, and on every tab as a line, until the daemon restarted.

type cancelTrader struct {
	Trader
	answer domain.Order
}

func (c cancelTrader) Cancel(context.Context, domain.Symbol, string, bool) (domain.Order, error) {
	return c.answer, nil
}

type settlingAccount struct {
	Account
	t       Trader
	settled []domain.Order
}

func (s *settlingAccount) Trader() Trader        { return s.t }
func (s *settlingAccount) Touch()                {}
func (s *settlingAccount) Settle(o domain.Order) { s.settled = append(s.settled, o) }

func cancelWith(t *testing.T, answer domain.Order) *settlingAccount {
	t.Helper()
	acct := &settlingAccount{t: cancelTrader{answer: answer}}
	s := New(nil, nil, nil)
	s.Acquire = func(account.Key) (Account, func(), error) { return acct, func() {}, nil }
	ref := OrderRef{Venue: domain.Propr, VenueID: "held:s:46722:0.23747:1fce", Symbol: "BTCUSDC"}
	if _, err := s.Cancel(context.Background(), [16]byte{1}, ref); err != nil {
		t.Fatalf("cancel: %v", err)
	}
	return acct
}

func TestACancelledOrderLeavesTheAccount(t *testing.T) {
	acct := cancelWith(t, domain.Order{Status: domain.StatusCanceled})
	if len(acct.settled) != 1 {
		t.Fatalf("settled %d orders, want the one cancelled", len(acct.settled))
	}
	got := acct.settled[0]
	// The venue's answer named none of these; the account needs all three to
	// find the order it holds and the ledger row behind it.
	if got.Venue != domain.Propr || got.Symbol != "BTCUSDC" || got.VenueOrderID != "held:s:46722:0.23747:1fce" {
		t.Errorf("settled %+v, want the order asked about", got)
	}
}

func TestACancelNotYetFinishedIsLeftToTheVenue(t *testing.T) {
	acct := cancelWith(t, domain.Order{Status: domain.StatusOpen})
	if len(acct.settled) != 0 {
		t.Errorf("settled %+v, want nothing: the venue has not finished it", acct.settled)
	}
}

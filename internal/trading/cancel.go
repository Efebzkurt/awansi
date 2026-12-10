package trading

import (
	"context"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// Cancel withdraws a resting order.
//
// Ours or not: an order placed in the exchange's own app is still this
// person's order on this person's key, and the ledger is only written when it
// has a row to write to.
func (s *Service) Cancel(ctx context.Context, userID uuid.UUID, ref OrderRef) (domain.Order, error) {
	acct, release, err := s.Open(userID, ref.Venue)
	if err != nil {
		return domain.Order{}, err
	}
	defer release()

	acct.Touch()
	// A stop entry is a conditional order, and is named as one on the cancel.
	// Read off our own row where we have one.
	out, err := acct.Trader().Cancel(ctx, ref.Symbol, ref.VenueID,
		ref.Row.Type == domain.Stop || ref.Row.TriggerPrice > 0)
	if err != nil {
		return domain.Order{}, refuse(refusal.Upstream, err.Error())
	}
	if ref.Known {
		if err := s.Ledger.ApplyOrderUpdate(ctx, userID, out, nil); err != nil {
			s.Log.Warn("recording a cancel", "err", err)
		}
	}
	return out, nil
}

// History is the ledger's most recent orders on one venue, or on every venue
// when none is named.
func (s *Service) History(ctx context.Context, userID uuid.UUID, v domain.Venue) ([]store.OrderRow, error) {
	rows, err := s.Ledger.RecentOrders(ctx, userID, v, 50)
	if err != nil {
		return nil, refuse(refusal.Failed, "Your orders could not be loaded. Please try again.")
	}
	return rows, nil
}

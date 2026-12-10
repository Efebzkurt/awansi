package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// settleLedgerAgainst closes ledger rows the venue has stopped listing.
//
// The in-memory map above only ever holds what this process has heard about,
// so reseating it fixes the screen for as long as the daemon lives and leaves
// the rows behind it untouched. Those rows outlive everything: an order
// cancelled from the exchange's own app while the daemon was down is recorded
// here as open forever, because the event that would have closed it was never
// delivered to anybody.
//
// That was invisible until the browser began seeding itself from this table,
// and then it was five orders on a chart that the exchange had no record of,
// worse than not showing them at all, because a line saying an order is resting
// is a reason not to place one.
//
// Only open and partial are settled by absence. Submitting and unknown are
// reconcileOrders' business: those have no answer yet, and absence from the
// book is exactly what they are expected to look like.
func (a *Account) settleLedgerAgainst(ctx context.Context, seen map[string]bool,
	covered map[domain.Symbol]bool, asked int64) {
	rows, err := a.store.LiveOrders(ctx, a.key.UserID)
	if err != nil {
		a.log.Debug("live orders while reseating", "err", err)
		return
	}

	// How many lookups this pass has spent. See confirmLimit.
	confirmed := 0

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		if row.Venue != a.key.Venue {
			continue
		}
		if row.Status != domain.StatusOpen && row.Status != domain.StatusPartial {
			continue
		}
		// A row with no venue id cannot be looked for in an answer that is keyed
		// by one, and one written since the question was asked cannot be spoken
		// for by it. The grace covers the gap between our insert and the venue's
		// acknowledgement.
		if row.VenueOrderID == "" || seen[row.VenueOrderID] {
			continue
		}
		// A market nobody asked about cannot have answered.
		if !covered[row.Symbol] {
			continue
		}
		if row.SubmittedAt.UnixMilli() > asked-settleGrace.Milliseconds() {
			continue
		}

		if confirmed >= confirmLimit {
			return
		}
		confirmed++

		suspect := domain.Order{
			VenueOrderID: row.VenueOrderID, ClientOrderID: row.ClientOrderID,
			Venue: row.Venue, Symbol: row.Symbol, Purpose: row.Purpose,
			Side: row.Side, Type: row.Type, Price: row.Price,
			TriggerPrice: row.TriggerPrice, Qty: row.Qty, FilledQty: row.FilledQty,
			// Cancelled rather than filled, for the reason ordersGone gives: a
			// fill leaves a trade behind and repairFills is what finds those.
			Status: domain.StatusCanceled,
			AtMS:   time.Now().UnixMilli(),
		}
		gone, sure := a.confirmGone(ctx, suspect)
		if !sure {
			continue
		}
		gone.AtMS = time.Now().UnixMilli()
		a.log.Info("closing an order the venue confirms it no longer has",
			"symbol", row.Symbol, "venue_order_id", row.VenueOrderID, "status", gone.Status)
		a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: a.key.Venue,
			Order: &gone, AtMS: gone.AtMS})
	}
}

// orderKey is how one order is held in the map: the venue's id, or ours until
// the venue has given one.
func orderKey(o domain.Order) string {
	if o.VenueOrderID != "" {
		return o.VenueOrderID
	}
	return o.ClientOrderID
}

// ordersGone is what we are holding that the venue no longer lists.
//
// An order cancelled from the exchange's own app, or filled while the socket
// was down, produces no event of its own. Without this it stays on the chart as
// a line waiting for a price that nothing is waiting for.
//
// `asked` is when the venue was asked, and it is the whole reason this is a
// function rather than a loop. An order placed while that request was in flight
// is in our map and legitimately absent from an answer that was already on its
// way back, so treating absence alone as death would cancel, on screen, an
// order the user had just placed and could see on the exchange. Anything we
// learned of after the question was asked is not something this answer can
// speak for, so it is left alone until the next pass.
//
// Marked cancelled rather than filled: a fill leaves a position and a trade
// behind, and repairFills is what finds those. Claiming a fill we never saw
// would put a number on the screen that no execution backs.
func ordersGone(held map[string]domain.Order, seen map[string]bool,
	covered map[domain.Symbol]bool, asked int64) []domain.Order {
	var gone []domain.Order
	for key, o := range held {
		if seen[key] || o.AtMS > asked {
			continue
		}
		// Only markets this pass actually asked about. An answer that was never
		// requested says nothing about the orders resting on it.
		if !covered[o.Symbol] {
			continue
		}
		done := o
		done.Status = domain.StatusCanceled
		gone = append(gone, done)
	}
	return gone
}

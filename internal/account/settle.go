package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// settleGrace is how long an order may sit unresolved before its absence from
// the venue is treated as an answer.
//
// An order is written down before it is sent, so for the moment between those
// two the exchange genuinely has no record of it and that is not a problem. The
// grace is what separates that ordinary second from an order that never landed:
// long enough that a slow acknowledgement is never mistaken for a failure,
// short enough that nobody is left looking at "submitting" for a minute.
const settleGrace = 45 * time.Second

// reconcileOrders resolves rows whose outcome the private stream never
// delivered.
//
// Two states end up here, and neither is a venue state. `submitting` is written
// before the request goes out; `unknown` is written when it went out and no
// answer came back. Both are this system recording what it does not know, and
// until now nothing ever came back to find out, the index for this query
// existed, the query existed, and the caller did not.
//
// What it must never do is resend. An order whose fate is unknown may be
// resting on the book, and asking again is how one intended position becomes
// two. So this only ever reads: it asks the venue what happened, and writes
// down the answer.
func (a *Account) reconcileOrders(ctx context.Context) {
	rows, err := a.store.LiveOrders(ctx, a.key.UserID)
	if err != nil {
		a.log.Debug("live orders", "err", err)
		return
	}

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		if row.Venue != a.key.Venue {
			continue
		}
		// Resting orders are the stream's job and it does that well. What is
		// worth a round trip is an order nobody has heard about.
		if row.Status != domain.StatusSubmitting && row.Status != domain.StatusUnknown {
			continue
		}
		if time.Since(row.SubmittedAt) < settleGrace {
			continue
		}
		a.settleOrder(ctx, row)
	}
}

// settleOrder asks the venue about one order and records what it says.
func (a *Account) settleOrder(ctx context.Context, row store.OrderRow) {
	out, err := a.trader.Order(ctx, row.Symbol, row.VenueOrderID, row.ClientOrderID)
	if err == nil {
		if uerr := a.store.ApplyOrderUpdate(ctx, a.key.UserID, out, nil); uerr != nil {
			a.log.Warn("recording a reconciled order", "err", uerr)
			return
		}
		a.log.Info("order settled by reconciliation",
			"coid", row.ClientOrderID, "status", out.Status)
		a.publish(domain.AccountEvent{
			Kind: domain.AccountOrder, Venue: a.key.Venue,
			Order: &out, AtMS: time.Now().UnixMilli(),
		})
		return
	}

	// The venue answering "no such order" is itself an answer, and the only one
	// that lets a row leave this state without a resend. It is safe precisely
	// because the client order id was reserved before the request went out: if
	// the exchange has never seen that id, the order never reached it, so
	// nothing is open and nothing is owed.
	//
	// Anything else, a timeout, a rate limit, a venue having a bad minute,
	// leaves the row exactly as it is, to be asked about again on the next pass.
	if !isNotFound(err) {
		a.log.Debug("reconciling an order", "coid", row.ClientOrderID, "err", err)
		return
	}

	if uerr := a.store.MarkOrderFailed(ctx, row.ID, domain.StatusRejected,
		"the exchange has no record of this order, so it never reached the book"); uerr != nil {
		a.log.Warn("recording an order the venue never saw", "err", uerr)
		return
	}
	a.log.Warn("order never reached the venue", "coid", row.ClientOrderID, "symbol", row.Symbol)

	gone := domain.Order{
		VenueOrderID: row.VenueOrderID, ClientOrderID: row.ClientOrderID,
		Venue: row.Venue, Symbol: row.Symbol, Purpose: row.Purpose,
		Side: row.Side, Type: row.Type, Price: row.Price, Qty: row.Qty,
		Status:       domain.StatusRejected,
		RejectReason: "the exchange has no record of this order",
		AtMS:         time.Now().UnixMilli(),
	}
	a.publish(domain.AccountEvent{
		Kind: domain.AccountOrder, Venue: a.key.Venue, Order: &gone, AtMS: gone.AtMS,
	})
}

// confirmGone asks the venue about one order that its open-orders answer did not
// mention, and reports whether it is really finished.
//
// Absence from a listing is a strong hint and a bad proof. The listing is one
// call whose answer can be short for reasons that have nothing to do with the
// order: a venue that keeps conditional orders on a second endpoint and answers
// one of the two, a page limit, a momentary inconsistency between an exchange's
// order service and its query service. Closing on that hint alone writes
// "cancelled" onto an order that is still live and still able to fill, which
// is the worst thing this ledger can say, because the user reads it and stops
// watching a position they still have.
//
// Measured on production, 2026-09-03: a limit sell resting at the exchange was
// listed by the venue at 20:42:15, absent from the next answer, and marked
// cancelled here at 20:42:30 while the exchange's own screen went on showing it
// resting for as long as anybody cared to look.
//
// So the hint is checked. One signed lookup for the specific order, through the
// same path that already knows to try a venue's conditional endpoint, and the
// order is closed only if the venue itself says it is done. A lookup that fails
// leaves the order alone: not knowing is a reason to wait, never a reason to
// declare.
//
// Returns the venue's own view of the order when it really is finished, so what
// gets recorded is the venue's status, filled, cancelled, expired, rather
// than this process's guess at one.
func (a *Account) confirmGone(ctx context.Context, o domain.Order) (domain.Order, bool) {
	got, err := a.trader.Order(ctx, o.Symbol, o.VenueOrderID, o.ClientOrderID)
	if err != nil {
		if isNotFound(err) {
			// The venue does not have it at all, which is the one answer that
			// makes absence conclusive.
			return o, true
		}
		if ctx.Err() == nil {
			a.log.Warn("could not confirm an order the venue stopped listing; leaving it open",
				"symbol", o.Symbol, "venue_order_id", o.VenueOrderID, "err", err)
		}
		return o, false
	}
	if !got.Status.Done() {
		// The listing was short, not the order finished. Worth a line: this is
		// the only place the disagreement is visible, and it was invisible for
		// as long as absence was treated as proof.
		a.log.Warn("the venue stopped listing an order it still holds; keeping it",
			"symbol", o.Symbol, "venue_order_id", o.VenueOrderID, "status", got.Status)
		return got, false
	}
	return got, true
}

// confirmLimit bounds how many of these lookups one pass will make.
//
// A pass that finds twenty orders missing is far more likely to be looking at a
// short answer than at twenty finished orders, and twenty signed lookups on one
// IP is its own problem. Past this the rest are left for the next pass, which
// is what the pass before this one did with all of them.
const confirmLimit = 10

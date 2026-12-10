// The bracket an entry was carrying, placed when it fills.
//
// Several things can notice that an entry filled: the order on the stream, the
// trade in the history, the reconciler's pass over entries still waiting, and
// the order path when a limit crosses on arrival. They race by design, and
// every one of them ends in ProtectEntry, where a claim in the ledger lets
// exactly one of them place the bracket.
//
// Why there are several ways in: a websocket carries nothing that happened
// while it was down. An entry that fills during a restart comes back as a
// trade in the history and a position at the venue, and nothing on the stream
// will ever say it filled. And the stream's own word is thin: Hyperliquid's
// order update carries an id, a size and a status, and not whether the order
// was an entry. The ledger row knows that, so the row decides, never the frame.

package account

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"math"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// protectRetryWindow is how long after its fill an entry with nothing open
// behind it is still worth another look.
//
// Right after a fill the venue's position can lag the order that made it, by a
// read or two. Past this, nothing open means the position was closed before it
// could be protected, the target hit or the person closed it, and the entry is
// settled rather than retried on every pass for a day.
const protectRetryWindow = 2 * time.Minute

// protectOnFill places the bracket an entry was carrying, once some of it has
// filled.
//
// The first fill and not the full one: the legs are sent for the whole
// position (see the venue's Protect), so a bracket placed on the first part
// also covers every part that fills after it. Waiting for the whole order left
// a partly filled entry that was then cancelled with no stop at all.
func (a *Account) protectOnFill(ctx context.Context, o domain.Order) {
	if o.ReduceOnly || o.Purpose == domain.PurposeTP || o.Purpose == domain.PurposeSL || o.Purpose == domain.PurposeClose {
		return
	}
	if o.Status != domain.StatusFilled && o.FilledQty <= 0 {
		return
	}
	row, err := a.entryRow(ctx, o.VenueOrderID, o.ClientOrderID)
	if err != nil {
		return
	}
	a.ProtectEntry(ctx, row)
}

// protectFromFill places the bracket for an entry whose fill this daemon
// learned of from the trade history rather than from the order.
func (a *Account) protectFromFill(ctx context.Context, f domain.Fill) {
	if f.VenueOrderID == "" {
		return
	}
	row, err := a.entryRow(ctx, f.VenueOrderID, "")
	if err != nil {
		return
	}
	a.ProtectEntry(ctx, row)
}

// entryRow finds the ledger row behind an order the venue reported, by the
// venue's id first and ours second.
func (a *Account) entryRow(ctx context.Context, venueOrderID, clientOrderID string) (store.OrderRow, error) {
	if venueOrderID != "" {
		row, err := a.store.OrderByVenueID(ctx, a.key.UserID, a.key.Venue, venueOrderID)
		if err == nil {
			return row, nil
		}
	}
	if clientOrderID != "" {
		return a.store.OrderByClientID(ctx, a.key.UserID, a.key.Venue, clientOrderID)
	}
	return store.OrderRow{}, store.ErrNoOrder
}

// carriesBracket reports whether a ledger row is an entry with a target or a
// stop still to place.
func carriesBracket(row store.OrderRow) bool {
	return row.Purpose == domain.PurposeEntry && !row.ReduceOnly &&
		(row.TakeProfit > 0 || row.StopLoss > 0)
}

// ProtectEntry places the bracket an entry carries, if nobody has yet.
//
// In order: claim it in the ledger, so one caller in any process goes on; read
// what is open now, since the size to protect is the position's and a closed
// position wants nothing; place the legs; write them down as this entry's
// children; tell the tabs. A bracket that will not place gives its claim back
// and says so out loud, because a position without its stop is the failure
// that costs money and the person has to know they are in it.
func (a *Account) ProtectEntry(ctx context.Context, row store.OrderRow) {
	if !carriesBracket(row) || a.trader == nil {
		return
	}
	won, err := a.store.ClaimProtection(ctx, row.ID)
	if err != nil {
		a.log.Error("claiming an entry's bracket", "symbol", row.Symbol, "err", err)
		return
	}
	if !won {
		return
	}

	pos, open, err := a.openFor(ctx, row.Symbol, row.Side)
	if err != nil {
		a.release(ctx, row)
		a.log.Error("PROTECTION NOT PLACED, the position could not be read",
			"symbol", row.Symbol, "err", err)
		a.notice(row.Symbol, "Target and Stop Not Placed Yet",
			"Your "+string(row.Symbol)+" entry filled, but the position could not be read to protect it. Retrying.")
		return
	}
	if !open {
		if time.Since(row.UpdatedAt) < protectRetryWindow {
			a.release(ctx, row)
		}
		a.log.Info("entry filled with nothing open behind it; no bracket to place",
			"symbol", row.Symbol, "venue_order_id", row.VenueOrderID)
		return
	}

	legs, err := a.trader.Protect(ctx, domain.Protection{
		Symbol: row.Symbol, Side: row.Side, Qty: math.Abs(pos.Qty),
		TakeProfit: row.TakeProfit, StopLoss: row.StopLoss,
	})
	if err != nil {
		a.release(ctx, row)
		a.log.Error("PROTECTION NOT PLACED, the position may be unprotected",
			"symbol", row.Symbol, "venue", a.key.Venue, "err", err)
		a.notice(row.Symbol, "Target and Stop Not Placed",
			"Your "+string(row.Symbol)+" entry filled, but its target and stop were refused: "+err.Error())
		return
	}

	parent := row.ID
	var unnamed []store.OrderRow
	for _, leg := range legs {
		l := leg
		if l.Status == domain.StatusRejected {
			a.log.Error("PROTECTIVE LEG REFUSED", "symbol", row.Symbol, "purpose", l.Purpose, "reason", l.RejectReason)
			a.notice(row.Symbol, "Part of the Bracket Was Refused",
				"The "+string(l.Purpose)+" for your "+string(row.Symbol)+" position was refused: "+l.RejectReason)
		}
		coid := l.ClientOrderID
		if coid == "" {
			coid = mintClientOrderID()
		}
		rec, _, err := a.store.ClaimOrder(ctx, store.OrderRow{
			UserID: a.key.UserID, Venue: a.key.Venue, Symbol: row.Symbol,
			ClientOrderID: coid, ParentID: &parent, Purpose: l.Purpose,
			Side: l.Side, Type: l.Type, TriggerPrice: l.TriggerPrice,
			Qty: math.Abs(pos.Qty), ReduceOnly: true, Status: l.Status,
			VenueOrderID: l.VenueOrderID,
		})
		if err != nil {
			a.log.Warn("recording a protective order", "err", err)
		} else if rec.VenueOrderID == "" && l.Status != domain.StatusRejected {
			unnamed = append(unnamed, rec)
		}
		a.publish(domain.AccountEvent{
			Kind: domain.AccountOrder, Venue: a.key.Venue, Order: &l,
			AtMS: time.Now().UnixMilli(),
		})
	}
	a.log.Info("bracket placed on fill", "symbol", row.Symbol, "venue", a.key.Venue,
		"tp", row.TakeProfit, "sl", row.StopLoss, "qty", math.Abs(pos.Qty))

	// Hyperliquid answers a target or a stop with "waiting for trigger" and
	// no id, which the account socket used to fill in a moment later. There is
	// no socket here now, so each leg is asked for by its client id: a leg the
	// ledger cannot name at the venue cannot be cancelled by its row.
	for _, rec := range unnamed {
		if _, err := a.Observe(ctx, rec); err != nil {
			a.log.Warn("reading back a protective order", "err", err)
		}
	}
}

// openFor is what the venue says is open on one symbol and side, now.
//
// Read fresh rather than from the stream's last word: right after a fill the
// stream's position frame and its order frame race, and this is the moment
// the size matters. A position that is not there yet is asked about twice
// more, briefly, before it counts as not there.
func (a *Account) openFor(ctx context.Context, sym domain.Symbol, side domain.Side) (domain.Position, bool, error) {
	var lastErr error
	for i := 0; i < 3; i++ {
		if i > 0 {
			select {
			case <-ctx.Done():
				return domain.Position{}, false, ctx.Err()
			case <-time.After(400 * time.Millisecond):
			}
		}
		list, err := a.trader.Positions(ctx)
		if err != nil {
			lastErr = err
			continue
		}
		lastErr = nil
		for _, p := range list {
			if p.Symbol == sym && p.Side == side && math.Abs(p.Qty) > 0 {
				return p, true, nil
			}
		}
	}
	if lastErr != nil {
		return domain.Position{}, false, lastErr
	}
	return domain.Position{}, false, nil
}

// release hands an entry's claim back so the next thing to notice tries again.
func (a *Account) release(ctx context.Context, row store.OrderRow) {
	// A cancelled request context must not be the reason the claim is kept.
	rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := a.store.ReleaseProtection(rctx, row.ID); err != nil {
		a.log.Error("releasing an entry's bracket claim", "symbol", row.Symbol, "err", err)
	}
}

// notice tells the tabs something the daemon did or could not do.
func (a *Account) notice(sym domain.Symbol, title, detail string) {
	a.publish(domain.AccountEvent{
		Kind: domain.AccountNotice, Venue: a.key.Venue,
		Notice: &domain.Notice{Level: "error", Title: title, Detail: detail, Symbol: sym},
		AtMS:   time.Now().UnixMilli(),
	})
}

// protectWaiting places the bracket of every entry that filled and is still
// waiting for one: the reconciler's net under every other way in.
func (a *Account) protectWaiting(ctx context.Context) {
	rows, err := a.store.UnprotectedEntries(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			a.log.Warn("listing entries waiting for a bracket", "err", err)
		}
		return
	}
	for _, row := range rows {
		a.ProtectEntry(ctx, row)
	}
}

// mintClientOrderID is a fresh id for a leg the venue gave none.
func mintClientOrderID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

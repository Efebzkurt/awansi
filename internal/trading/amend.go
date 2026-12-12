package trading

import (
	"context"
	"errors"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/trade"
	"github.com/google/uuid"
)

// AmendTicket is a request to move or resize an order, read and no more.
type AmendTicket struct {
	UserID uuid.UUID
	Ref    OrderRef

	Price        float64
	TriggerPrice float64
	Qty          float64
}

// Amend moves or resizes an order the venue is still holding.
func (s *Service) Amend(ctx context.Context, t AmendTicket) (domain.Order, error) {
	if t.Price <= 0 && t.TriggerPrice <= 0 && t.Qty <= 0 {
		return domain.Order{}, refuse(refusal.Invalid,
			"an amendment has to change a price or a size")
	}

	// Our own row, because the amendment is described against what the order
	// already is: its side, its kind, and the half of it that is not changing.
	if !t.Ref.Known {
		return domain.Order{}, refuse(refusal.NotFound,
			"this terminal has no record of that order, so there is nothing to amend")
	}
	row := t.Ref.Row

	acct, release, err := s.Open(t.UserID, t.Ref.Venue)
	if err != nil {
		return domain.Order{}, err
	}
	defer release()

	if !restingNow(row, acct.Snapshot().Orders) && !s.restingAtVenue(ctx, acct, row) {
		return domain.Order{}, refuse(refusal.Conflict, "This order is no longer open, so it cannot be changed.")
	}

	inst, err := s.instrumentFor(ctx, acct, t.Ref.Venue, row.Symbol)
	if err != nil {
		return domain.Order{}, err
	}
	mark, err := s.markFor(t.Ref.Venue, row.Symbol)
	if err != nil {
		return domain.Order{}, err
	}

	// The amendment as the order would be if it went in now: whatever the
	// request changes, over what the row already says. Validate then holds it to
	// every rule a new order meets, the tick, the step, the minimum size, the
	// decimal-point guard, and for a stop the side of the market it has to
	// trigger from.
	next := trade.Request{
		Venue: t.Ref.Venue, Symbol: row.Symbol, Side: row.Side, Type: row.Type,
		Price:        pickF(t.Price, row.Price),
		TriggerPrice: pickF(t.TriggerPrice, row.TriggerPrice),
		Qty:          pickF(t.Qty, row.Qty),
		ReduceOnly:   row.ReduceOnly, ClientOrderID: row.ClientOrderID,
	}

	// An entry moved to the other side of the market changes kind on the way.
	//
	// Placing from the chart already works this way: a buy clicked below the
	// market is a limit and the same buy above it is a stop, because the side
	// of the market is what names the order. Moving one used to keep the kind
	// it was placed as, so a stop buy dragged under the price was refused as a
	// stop that would fire at once, and a limit buy dragged over it was a limit
	// through the market. The same level a new order is sent at was refused for
	// an order that already existed, and the reader had to cancel and place it
	// again to get what the chart had shown them.
	//
	// Decided against the mark read above, as the amendment goes out, rather
	// than where the market was when the drag began: the kind has to match the
	// price at the moment the order is sent.
	if level := movedLevel(t, row.Type); level > 0 && switchable(row) {
		if kind := entryKindAt(row.Side, level, mark); kind != row.Type {
			// A part already filled is a position with its bracket placed on
			// it, and what rests is the rest of an order rather than an order.
			// Withdrawing it and placing the full size again would buy what was
			// already bought.
			if row.FilledQty > 0 {
				return domain.Order{}, refuse(refusal.Invalid,
					"Part of this order has filled, so it cannot be turned into a "+string(kind)+
						" here. Cancel what is left and place a new order at that level.")
			}
			next.Type = kind
			next.Price, next.TriggerPrice = 0, 0
			if kind == domain.Stop {
				next.TriggerPrice = level
			} else {
				next.Price = level
			}
		}
	}
	out, err := trade.Validate(next, inst, mark,
		// Zeroed, and Read left false with it: an amendment moves an order that
		// already exists, so there is no size to work out from a balance and
		// nothing for the affordability checks to bound. False is what keeps
		// them from reading these zeroes as an account with nothing in it.
		trade.Account{},
		trade.Limits{MaxNotional: trade.MaxNotionalDefault, MaxLeverage: inst.MaxLeverage})
	if err != nil {
		return domain.Order{}, refuse(refusal.Invalid, err.Error())
	}

	acct.Touch()

	// A stop entry is not moved in place, and neither is an entry changing
	// kind: no venue's modify turns a limit into a trigger order or back. Both
	// are withdrawn and replaced. Below this line the old order is on its way
	// off the book, which is why every refusal above it comes first.
	if out.Type != row.Type {
		return s.reseat(ctx, acct, t, row, out)
	}
	if row.Type == domain.Stop {
		// An amendment to where the order already is would take it off the book
		// and put an identical one back: a new id, a place at the back of the
		// queue, and a window with nothing resting, all to arrive where it
		// started. The venue's own answer to a no-op amendment is a refusal, so
		// nothing is lost by not sending it.
		if out.TriggerPrice == row.TriggerPrice && out.Price == row.Price && out.Qty == row.Qty {
			return domain.Order{}, refuse(refusal.Invalid,
				"that order is already where you are putting it")
		}
		return s.reseat(ctx, acct, t, row, out)
	}

	amended, err := acct.Trader().AmendOrder(ctx, domain.OrderAmend{
		Symbol: row.Symbol, VenueOrderID: row.VenueOrderID, Side: row.Side, Type: row.Type,
		Price: out.Price, TriggerPrice: out.TriggerPrice, Qty: out.Qty,
		ClientOrderID: row.ClientOrderID, ReduceOnly: row.ReduceOnly, Filled: row.FilledQty,
	})
	if err != nil {
		// Turned down before it was sent: the move is what was wrong, and the
		// order is still resting where it was.
		if declined := (exchange.Declined{}); errors.As(err, &declined) {
			return domain.Order{}, refuse(refusal.Invalid, err.Error())
		}
		return domain.Order{}, refuse(refusal.Upstream, err.Error())
	}

	// The venue's answer over our row. A thin reply, some venues send back
	// little more than the id, must not blank what we already knew, so the
	// fields the amendment set are filled in from what was sent.
	if amended.Price <= 0 {
		amended.Price = out.Price
	}
	if amended.TriggerPrice <= 0 {
		amended.TriggerPrice = out.TriggerPrice
	}
	if amended.Qty <= 0 {
		amended.Qty = out.Qty
	}
	if amended.VenueOrderID == "" {
		amended.VenueOrderID = row.VenueOrderID
	}
	// What ties the answer to the order a tab is holding when the venue's id
	// has changed under it.
	if amended.ClientOrderID == "" {
		amended.ClientOrderID = row.ClientOrderID
	}

	// The ledger failing is worth a line and nothing else. The amendment
	// happened at the exchange, and answering with a failure would be a lie
	// about an order that has already moved.
	if err := s.Ledger.ApplyOrderUpdate(ctx, t.UserID, amended, nil); err != nil {
		s.Log.Warn("recording an amendment", "err", err)
	}
	// A move that gave the order a new exchange id races the old id's ending.
	// Propr's move is a cancel and a new order, and its account stream reported
	// the cancel before the move had answered: that ended the row under the
	// old id, and since an ended row stays ended, the update above could only
	// change the id. The row then read canceled while the new order rested, so
	// a reload drew it without its TP and SL, and it stayed canceled after it
	// filled. The row is this order, so it is set to the replacement by its own
	// id, status included.
	if amended.VenueOrderID != row.VenueOrderID {
		status := amended.Status
		if status == "" {
			status = domain.StatusOpen
		}
		if err := s.Ledger.MarkOrderSent(ctx, row.ID, amended.VenueOrderID, status, nil); err != nil {
			s.Log.Warn("recording an amended order's new id", "err", err)
		}
	}
	return amended, nil
}

// reseat moves an entry by taking it off the book and putting a new one where
// the amendment asked for, of the kind the amendment says.
//
// Two orders come here. A stop entry, which is not modified in place: the
// venue's modify has not been driven against a real account with a trigger
// order. Dragging the line used to answer with a refusal and tell the reader
// to withdraw the order and place another by hand, which is a description of
// the work done here. And an entry dragged across the market, a limit becoming
// a stop or a stop becoming a limit, which no venue's modify does at all.
//
// Cancel and replace is the thing AmendOrder exists to avoid, and its two costs
// are real: between the calls there is nothing resting, and the replacement
// joins the queue at the back of its price. Neither is avoidable here, because
// the venue offers no other way to move the order, so what matters is that they
// are paid in the open. Everything that can refuse the new level has refused
// before this is called, and if the replacement is refused the answer says the
// old order is gone rather than reporting a move that did not happen.
//
// The new order is a new row with a new client order id. Reusing the old one
// would collide with the claim already in the ledger and answer a move with
// "already sent", and the venue's own id changes either way.
func (s *Service) reseat(ctx context.Context, acct Account, t AmendTicket,
	row store.OrderRow, out domain.PlaceOrder) (domain.Order, error) {

	// A conditional order is named as one on the cancel: the old order's kind,
	// whatever the new one's is.
	if _, err := acct.Trader().Cancel(ctx, row.Symbol, row.VenueOrderID, row.Type == domain.Stop); err != nil {
		// Nothing has moved. The order is where it was, so this is an answer
		// about an order that is still resting.
		return domain.Order{}, refuse(refusal.Upstream, err.Error())
	}

	// Through the account, which writes the ledger and also takes the order off
	// what the account holds and tells the tabs. Written to the ledger alone,
	// the withdrawn stop stayed on every tab as a second entry line, and on
	// Propr the reseat pass then asked about it and re-armed it. See
	// account.Settle.
	gone := domain.Order{
		Venue: row.Venue, Symbol: row.Symbol, Side: row.Side, Type: row.Type,
		VenueOrderID: row.VenueOrderID, ClientOrderID: row.ClientOrderID,
		Price: row.Price, TriggerPrice: row.TriggerPrice, Qty: row.Qty, Status: domain.StatusCanceled,
	}
	acct.Settle(gone)

	coid, err := newClientOrderID()
	if err != nil {
		return domain.Order{}, refuse(refusal.Failed,
			"that order was withdrawn and nothing is resting on "+string(row.Symbol)+
				" now: an order id could not be built for the replacement")
	}

	next := domain.PlaceOrder{
		Symbol: row.Symbol, Side: row.Side, Type: out.Type,
		Qty: out.Qty, Price: out.Price, TriggerPrice: out.TriggerPrice,
		ReduceOnly: row.ReduceOnly, ClientOrderID: coid, Leverage: row.Leverage,
		// The levels the entry was holding. These are a plan this side keeps
		// until the entry fills, and an entry that lost them on the
		// way to a new price is an entry that fills unprotected.
		TakeProfit: row.TakeProfit, StopLoss: row.StopLoss,
	}

	parent := row.ParentID
	claimed, created, err := s.Ledger.ClaimOrder(ctx, store.OrderRow{
		UserID: t.UserID, Venue: row.Venue, Symbol: row.Symbol,
		ClientOrderID: coid, ParentID: parent, Purpose: row.Purpose,
		Side: row.Side, Type: out.Type, Price: out.Price, TriggerPrice: out.TriggerPrice,
		Qty: out.Qty, ReduceOnly: row.ReduceOnly, Leverage: row.Leverage,
		TakeProfit: row.TakeProfit, StopLoss: row.StopLoss,
		Status: domain.StatusSubmitting,
	})
	if err != nil || !created {
		s.Log.Error("claiming a replacement entry", "err", err)
		return domain.Order{}, refuse(refusal.Failed,
			"that order was withdrawn and nothing is resting on "+string(row.Symbol)+
				" now: the replacement could not be recorded")
	}

	placed, _, err := acct.Trader().Place(ctx, next)
	if err != nil {
		status := domain.StatusRejected
		if errors.Is(err, context.DeadlineExceeded) || strings.Contains(err.Error(), "did not answer") {
			// The replacement may be resting after all, so it is left for the
			// reconciler rather than declared dead.
			status = domain.StatusUnknown
		}
		if uerr := s.Ledger.MarkOrderFailed(ctx, claimed.ID, status, err.Error()); uerr != nil {
			s.Log.Error("recording a failed replacement", "err", uerr)
		}
		// The one outcome nobody should have to work out from a silence.
		return domain.Order{}, refusal.Error{
			Kind: refusal.Upstream,
			Msg: "that order was withdrawn and the new one was refused, so nothing is " +
				"resting on " + string(row.Symbol) + " now: " + err.Error(),
			Extra: map[string]any{"status": status, "coid": coid},
		}
	}

	if err := s.Ledger.MarkOrderSent(ctx, claimed.ID, placed.VenueOrderID, placed.Status, nil); err != nil {
		s.Log.Error("recording a replacement entry", "err", err)
	}

	// The venue's answer over what was sent, the way an amendment fills in a
	// thin reply: what came back must not blank what is already known.
	// The kind above all: an answer without one would leave a tab drawing a
	// limit as the stop it was a moment ago.
	if placed.Type == "" {
		placed.Type = out.Type
	}
	if placed.Price <= 0 {
		placed.Price = out.Price
	}
	if placed.TriggerPrice <= 0 {
		placed.TriggerPrice = out.TriggerPrice
	}
	if placed.Qty <= 0 {
		placed.Qty = out.Qty
	}
	if placed.ClientOrderID == "" {
		placed.ClientOrderID = coid
	}
	placed.Venue, placed.Symbol = row.Venue, row.Symbol

	s.Log.Info("entry reseated", "user", t.UserID, "venue", row.Venue, "symbol", row.Symbol,
		"from_type", row.Type, "from", restingLevel(row.Type, row.Price, row.TriggerPrice),
		"to_type", out.Type, "to", restingLevel(out.Type, out.Price, out.TriggerPrice), "coid", coid)
	return placed, nil
}

// movedLevel is the level an amendment puts an entry at, or zero when it only
// resizes. The chart sends the field the order's own kind rests in, a trigger
// for a stop and a price for a limit, and either is read as where the line
// was let go.
func movedLevel(t AmendTicket, kind domain.OrderType) float64 {
	if kind == domain.Stop && t.TriggerPrice > 0 {
		return t.TriggerPrice
	}
	if t.Price > 0 {
		return t.Price
	}
	return t.TriggerPrice
}

// switchable is whether an order is an entry that can change kind: a limit or
// a stop that opens or adds. A reduce-only order, a close or a leg of a
// bracket keeps the kind it was placed as.
func switchable(row store.OrderRow) bool {
	return row.Purpose == domain.PurposeEntry && !row.ReduceOnly &&
		(row.Type == domain.Limit || row.Type == domain.Stop)
}

// entryKindAt is the kind of entry a level names, from the side of the market
// it is on: the same table the ticket places from, see useFire.js.
//
//	          below the market      above the market
//	buy       limit, the dip        stop, the breakout
//	sell      stop, the breakdown   limit, the rip
//
// At the market itself it is a limit, as it is in the ticket: a stop there
// would fire the moment it went in.
func entryKindAt(side domain.Side, level, mark float64) domain.OrderType {
	if side == domain.Buy && level > mark || side == domain.Sell && level < mark {
		return domain.Stop
	}
	return domain.Limit
}

// restingLevel is where an order of a kind rests: its trigger for a stop and
// its price for anything else.
func restingLevel(kind domain.OrderType, price, trigger float64) float64 {
	if kind == domain.Stop {
		return trigger
	}
	return price
}

// restingNow is whether an order is on the book: the ledger says so, or the
// venue's own listing, which the account snapshot holds, still has it. The
// listing outranks a row that closed in error. A Hyperliquid order the ledger
// had lost was found resting again and could be cancelled but not moved.
func restingNow(row store.OrderRow, live []domain.Order) bool {
	if row.Status == domain.StatusOpen || row.Status == domain.StatusPartial {
		return true
	}
	for _, o := range live {
		if o.Status.Done() {
			continue
		}
		if row.VenueOrderID != "" && o.VenueOrderID == row.VenueOrderID {
			return true
		}
		if row.ClientOrderID != "" && o.ClientOrderID == row.ClientOrderID {
			return true
		}
	}
	return false
}

// restingAtVenue asks the venue whether an order the ledger has not settled is
// still resting.
//
// The ledger answers first, see restingNow. This is for the rows it cannot
// speak for yet, an order still marked as submitting or unknown, on an
// account no tab is streaming, whose snapshot has never heard of the order.
// One order's status is the cheapest question the venue answers.
func (s *Service) restingAtVenue(ctx context.Context, acct Account, row store.OrderRow) bool {
	if row.VenueOrderID == "" && row.ClientOrderID == "" {
		return false
	}
	o, err := acct.Trader().Order(ctx, row.Symbol, row.VenueOrderID, row.ClientOrderID)
	if err != nil {
		return false
	}
	return !o.Status.Done()
}

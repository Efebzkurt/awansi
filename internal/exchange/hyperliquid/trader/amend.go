package trader

import (
	"context"
	"fmt"
	"math"
	"strconv"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// AmendProtection moves the target and the stop on an order still on the book.
//
// The bracket is two further orders, so changing it is replacing those, which
// is what Protect already does, sized from the entry rather than from a
// position. The legs placed are returned.
func (t *Trader) AmendProtection(ctx context.Context, a domain.BracketAmend) ([]domain.Order, error) {
	if a.Symbol == "" {
		return nil, fmt.Errorf("%s: an amendment needs a symbol", t.venue)
	}
	if a.VenueOrderID == "" {
		return nil, fmt.Errorf("%s: that order has no exchange id yet, so there is "+
			"nothing on the book to amend", t.venue)
	}
	if a.Side != domain.Buy && a.Side != domain.Sell {
		return nil, fmt.Errorf("%s: an amendment needs the side of the resting order", t.venue)
	}

	if a.Qty <= 0 {
		return nil, fmt.Errorf("%s: the resting order has no size to set a TP or SL for", t.venue)
	}
	// Deliberately the same call an open position takes, so a second
	// implementation would be two ways to spell one request.
	//
	// It does care whether the thing it closes exists: an entry that has not
	// filled cannot be given a position bracket here at all. The caller is the
	// one that knows, see handleProtectRestingOrder, which records the levels
	// as a plan and lets protectOnFill place them on the fill.
	return t.Protect(ctx, domain.Protection{
		Symbol: a.Symbol, Side: a.Side, Qty: a.Qty,
		TakeProfit: a.TakeProfit, StopLoss: a.StopLoss,
	})
}

// AmendOrder moves or resizes an order that has not filled.
//
// What it replaces is cancel-and-replace, which is what this terminal did until
// now and what it costs is real: between the cancel and the new order there is
// a window with nothing on the book, and the replacement goes to the back of
// the queue at its price. An amendment keeps the order's identity, its id,
// its bracket, and on a price-unchanged resize its place in the queue, which is
// the venue's rule rather than ours.
//
// Every venue here spells it as one call. The size and the price go through the
// venue's own rounding for the same reason placing does: ours bounds what the
// UI offers, theirs is what the exchange will accept.
func (t *Trader) AmendOrder(ctx context.Context, a domain.OrderAmend) (domain.Order, error) {
	if a.Symbol == "" {
		return domain.Order{}, fmt.Errorf("%s: an amendment needs a symbol", t.venue)
	}
	if a.VenueOrderID == "" {
		return domain.Order{}, fmt.Errorf("%s: that order has no exchange id yet, so there "+
			"is nothing on the book to amend", t.venue)
	}
	if a.Side != domain.Buy && a.Side != domain.Sell {
		return domain.Order{}, fmt.Errorf("%s: an amendment needs the side of the resting order", t.venue)
	}
	if a.Price <= 0 && a.TriggerPrice <= 0 && a.Qty <= 0 {
		return domain.Order{}, fmt.Errorf("%s: an amendment has to change something", t.venue)
	}
	// A stop entry is not amended in place. Hyperliquid's modify would take a
	// trigger order, and is not trusted with one here yet: stop entries are
	// withdrawn and placed again, which is the path that has been driven
	// against a real account. The caller takes the order off the book itself,
	// which is what dragging one on the chart does, see trading.reseat. This stays
	// as the answer for anything that did not.
	if a.Type == domain.Stop {
		return domain.Order{}, fmt.Errorf(
			"%s will not change a stop entry once it is placed: "+
				"withdraw it and place another at the level you want", t.venue)
	}

	m, err := t.resolve(ctx, a.Symbol)
	if err != nil {
		return domain.Order{}, err
	}

	oid, err := strconv.ParseInt(a.VenueOrderID, 10, 64)
	if err != nil {
		return domain.Order{}, fmt.Errorf("%s: order id %q is not a number", t.venue, a.VenueOrderID)
	}

	qty := a.Qty
	if a.Filled > 0 && qty > 0 && qty <= a.Filled {
		// What is left would be nothing or less, and the venue would read
		// the size as a fresh remainder and trade it again in full.
		return domain.Order{}, fmt.Errorf("%s: %g %s of that order has already filled, so it "+
			"cannot be made %g. Cancel what is left instead", t.venue, a.Filled, m.inst.Base, a.Qty)
	}
	if a.Filled > 0 && qty > a.Filled {
		// Hyperliquid's modify places what is left, so a part filled order is
		// amended at its remainder. At the full size the part that already
		// traded would be put back on the book.
		qty -= a.Filled
	}
	if t.amount(m, qty) <= 0 {
		return domain.Order{}, fmt.Errorf("%s: the smallest size on %s is %g %s",
			t.venue, a.Symbol, math.Max(m.inst.MinQty, m.inst.StepSize), m.inst.Base)
	}

	// The amended order is a whole order on this venue, the size and the
	// price both through its own rounding. Its client id is what the ledger
	// follows it by if the venue's id changes, and a reduce-only order sent
	// without the flag would be allowed to open a position the other way.
	o := orderRequest{
		side: a.Side, market: a.Type == domain.Market, qty: qty,
		reduceOnly: a.ReduceOnly, cloid: a.ClientOrderID,
	}
	if a.Type == domain.Limit {
		o.price = t.price(m, a.Price)
	}

	cctx, cancel := t.call(ctx)
	defer cancel()

	st, err := t.modify(cctx, m, oid, o)
	if err != nil {
		return domain.Order{}, refused(t.venue, "amending "+a.VenueOrderID, err)
	}

	out := domain.Order{Venue: t.venue, Purpose: domain.PurposeEntry, Status: domain.StatusUnknown}
	switch {
	case st.Resting:
		out.Status = domain.StatusOpen
	case st.Filled:
		out.Status = domain.StatusFilled
		out.FilledQty = hyperliquid.WireFloat(st.TotalSz)
		out.AvgPrice = hyperliquid.WireFloat(st.AvgPx)
	}
	if st.Oid > 0 {
		out.VenueOrderID = strconv.FormatInt(st.Oid, 10)
	}
	// Some venues answer an amendment with the id and little else. What the
	// caller records has to name the market and the side whatever came back,
	// or a thin reply would blank the row it is meant to update.
	if out.Symbol == "" {
		out.Symbol = a.Symbol
	}
	if out.Side == "" {
		out.Side = a.Side
	}
	if out.Type == "" {
		out.Type = a.Type
	}
	// The one id that survives the modify. The venue's id is new, and this is
	// how the order is still recognised as the same one.
	out.ClientOrderID = a.ClientOrderID
	return out, nil
}

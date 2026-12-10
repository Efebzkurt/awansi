package trader

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Place sends one order, with its protection attached or following.
//
// Returns the entry and any follow-up orders separately: the take-profit and
// stop-loss are two more orders after the fact, and the caller records
// whatever comes back.
func (t *Trader) Place(ctx context.Context, req domain.PlaceOrder) (domain.Order, []domain.Order, error) {
	m, err := t.resolve(ctx, req.Symbol)
	if err != nil {
		return domain.Order{}, nil, err
	}

	// Margin type is not touched here, deliberately. It is a per-market setting
	// the user sets from the ticket, where the real state is on screen beside
	// the leverage that shares its scope, and changing it as a side effect of
	// an order would be this terminal altering a venue setting nobody asked it
	// to. A venue may reset a market's leverage when its margin type changes,
	// so the two must not race each other on the order path either.
	if req.Leverage > 0 {
		if err := t.SetLeverage(ctx, req.Symbol, req.Leverage); err != nil {
			// Not fatal. A venue refuses a leverage change while a position is
			// open, and the order that adds to that position is still valid at
			// the leverage already set. Reported, not thrown.
			t.log.Warn("leverage not changed", "symbol", req.Symbol, "err", err)
		}
	}

	// The venue's own rounding decides the number actually sent. Ours bounds
	// what the UI offers; this is what the exchange will accept.
	amount := t.amount(m, req.Qty)
	if amount <= 0 {
		return domain.Order{}, nil, fmt.Errorf("%s: the smallest size on %s is %g %s",
			t.venue, req.Symbol, math.Max(m.inst.MinQty, m.inst.StepSize), m.inst.Base)
	}

	o := orderRequest{side: req.Side, qty: req.Qty, reduceOnly: req.ReduceOnly, cloid: req.ClientOrderID}
	switch req.Type {
	case domain.Limit:
		if req.Price <= 0 {
			return domain.Order{}, nil, errors.New("a limit order needs a price")
		}
		o.price = t.price(m, req.Price)
	case domain.Stop:
		// A stop entry is the venue's trigger order, which watches the mark:
		// one watching the last trade is one somebody else can hit for you.
		// It fires at market, and does not reduce, which is what makes it an
		// entry rather than an exit.
		if req.TriggerPrice <= 0 {
			return domain.Order{}, nil, errors.New("a stop entry needs a trigger price")
		}
		o.market, o.trigger, o.tpsl = true, req.TriggerPrice, "sl"
	default:
		o.market = true
	}

	cctx, cancel := t.call(ctx)
	defer cancel()

	entry, err := t.placeOne(cctx, m, o)
	if err != nil {
		return domain.Order{}, nil, refused(t.venue, "placing the order", err)
	}
	entry.Purpose = domain.PurposeEntry
	if entry.ClientOrderID == "" {
		entry.ClientOrderID = req.ClientOrderID
	}

	follow := t.attachAfter(ctx, m, req)
	return entry, follow, nil
}

// attachAfter places the target and the stop as orders of their own.
//
// The race is real and worth stating plainly: between the
// entry filling and these landing, the position has no stop. They are sent
// immediately and their failure is reported loudly rather than swallowed,
// a position with no stop is the failure that costs money, and the user has to
// know it is the state they are in.
func (t *Trader) attachAfter(ctx context.Context, m market, req domain.PlaceOrder) []domain.Order {
	if req.TakeProfit <= 0 && req.StopLoss <= 0 {
		return nil
	}
	// Only for an entry that is filling now.
	//
	// These legs close a position, and an order that closes a position it does
	// not have is refused: a limit or a stop entry sent with a bracket would
	// have both legs rejected the moment they were sent.
	//
	// So a bracket on an entry that has not filled is a plan rather than an
	// order, held on the entry's row and placed by the account when the fill
	// arrives, see Account.protectOnFill. A market entry still gets its legs
	// here, because by the time this runs there is a position for them to close.
	if req.Type != domain.Market {
		return nil
	}

	// The same turn a dragged level takes, see legsTurn: this withdraws and
	// places them too.
	done := t.legsTurn(req.Symbol)
	defer done()

	// Replace the protection on this symbol rather than add to it.
	//
	// The legs below are sent closePosition, which closes whatever is open when
	// it triggers. That is what makes stacking entries safe here at all, since
	// a position added to later is still fully covered. But it also means two
	// of them are not two stops on two entries. They are two stops on one
	// position, and the first one touched closes all of it, at a level chosen
	// for a position half the size.
	//
	// Adding to a position and dragging its stop are the same act: both say
	// where the exits on the one merged position now sit. So both withdraw what
	// is resting first, and what the user is left with is one target and one
	// stop covering everything they hold.
	//
	// A failure to withdraw stops the legs being placed, because a stop that
	// would not cancel plus a new one is the doubled close this is preventing.
	// Reported as a rejection rather than swallowed: the position keeps the
	// protection it already had, at its old levels, and the user has to know
	// the new ones did not take.
	//
	// Skipped when this entry opens the position rather than adding to it.
	// There is nothing resting to replace then, and the request that would
	// prove it is one more round trip spent in the window this function's own
	// warning is about.
	if req.AddsToPosition {
		if err := t.withdrawProtection(ctx, req.Symbol); err != nil {
			t.log.Error("PROTECTION NOT REPLACED, the position keeps its previous levels",
				"symbol", req.Symbol, "err", err)
			return []domain.Order{{
				Venue: t.venue, Symbol: req.Symbol, Purpose: domain.PurposeSL,
				Side: req.Side.Opposite(), Type: domain.Market,
				Status: domain.StatusRejected, RejectReason: err.Error(),
				AtMS: time.Now().UnixMilli(),
			}}
		}
	}

	exit := req.Side.Opposite()
	var out []domain.Order

	for _, leg := range []struct {
		price   float64
		purpose domain.OrderPurpose
	}{
		{req.TakeProfit, domain.PurposeTP},
		{req.StopLoss, domain.PurposeSL},
	} {
		if leg.price <= 0 {
			continue
		}
		// The venue's spelling of a leg that closes whatever is open, at
		// market, when the mark gets there: a position TP/SL. One place says
		// it, the same place Protect asks, so a leg placed with an entry and a leg placed
		// by dragging a line cannot be two different orders.
		cctx, cancel := t.call(ctx)
		o, err := t.placeOne(cctx, m, protectiveLeg(leg.purpose, exit, req.Qty, t.price(m, leg.price)))
		cancel()

		if err != nil {
			t.log.Error("PROTECTION NOT PLACED, the position may be unprotected",
				"symbol", req.Symbol, "leg", leg.purpose, "err", err)
			out = append(out, domain.Order{
				Venue: t.venue, Symbol: req.Symbol, Purpose: leg.purpose,
				Side: exit, Type: domain.Market, TriggerPrice: leg.price,
				Status: domain.StatusRejected, RejectReason: err.Error(),
				AtMS: time.Now().UnixMilli(),
			})
			continue
		}
		o.Purpose = leg.purpose
		out = append(out, o)
	}
	return out
}

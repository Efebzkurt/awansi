package trader

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/orderkit"
)

// Protect makes the resting protection on one symbol match what was asked for.
//
// Replace, not add, and only what changed. A level already resting at the price
// asked for is left where it is; a level that moved or was removed has its
// resting order withdrawn, and a new one is placed where one is wanted. So
// dragging a stop three times leaves one stop rather than three, and the target
// beside it is never touched: it used to be cancelled and placed again on every
// move of the stop, two requests and two toasts for a level nobody moved, and a
// moment with no target at the venue at all. See orderkit.LegPlan.
//
// Withdrawn before placed. There is a window between the cancel and the place
// where that one level is not at the venue, and it is short and reported rather
// than hidden by placing first and leaving two stops behind if the cancel then
// fails.
//
// One change at a time per market, see legsTurn.
//
// A leg that will not place is returned as a rejected order rather than as an
// error on the whole call. The caller has to be able to say "the target moved,
// the stop did not", reporting one failure as total failure would have the UI
// redraw both levels where they were.
func (t *Trader) Protect(ctx context.Context, p domain.Protection) ([]domain.Order, error) {
	if p.Symbol == "" {
		return nil, fmt.Errorf("%s: a TP or SL needs a symbol", t.venue)
	}
	if p.Qty <= 0 {
		return nil, fmt.Errorf("%s: there is no open position in %s to set a TP or SL on", t.venue, p.Symbol)
	}
	if p.Side != domain.Buy && p.Side != domain.Sell {
		return nil, fmt.Errorf("%s: a TP or SL needs the side of the open position", t.venue)
	}

	m, err := t.resolve(ctx, p.Symbol)
	if err != nil {
		return nil, err
	}

	done := t.legsTurn(p.Symbol)
	defer done()

	held, err := t.restingProtection(ctx, p.Symbol)
	if err != nil {
		return nil, err
	}

	type legStep struct {
		price   float64
		purpose domain.OrderPurpose
		place   bool
	}
	var steps []legStep
	var withdraw []domain.Order
	for _, leg := range []struct {
		price   float64
		purpose domain.OrderPurpose
	}{
		{p.TakeProfit, domain.PurposeTP},
		{p.StopLoss, domain.PurposeSL},
	} {
		want := 0.0
		if leg.price > 0 {
			want = t.price(m, leg.price)
		}
		cancel, place := orderkit.LegPlan(held, leg.purpose, want)
		withdraw = append(withdraw, cancel...)
		steps = append(steps, legStep{price: leg.price, purpose: leg.purpose, place: place})
	}

	// Every withdrawal before any placement, and an error on one means nothing
	// is placed: a second stop beside one that would not cancel is how a
	// position gets closed twice.
	for _, o := range withdraw {
		if _, err := t.Cancel(ctx, p.Symbol, o.VenueOrderID, false); err != nil {
			return nil, fmt.Errorf("%s: the existing %s on %s could not be withdrawn, so "+
				"nothing was changed: %w", t.venue, o.Purpose, p.Symbol, err)
		}
	}

	exit := p.Side.Opposite()
	out := make([]domain.Order, 0, 2)

	for _, leg := range steps {
		if !leg.place {
			continue
		}
		cctx, cancel := t.call(ctx)
		o, err := t.placeOne(cctx, m, protectiveLeg(leg.purpose, exit, p.Qty, t.price(m, leg.price)))
		cancel()

		if err != nil {
			t.log.Error("PROTECTION NOT PLACED, the position may be unprotected",
				"symbol", p.Symbol, "leg", leg.purpose, "err", err)
			out = append(out, domain.Order{
				Venue: t.venue, Symbol: p.Symbol, Purpose: leg.purpose,
				Side: exit, Type: domain.Market, TriggerPrice: leg.price,
				Status: domain.StatusRejected, RejectReason: err.Error(),
				AtMS: time.Now().UnixMilli(),
			})
			continue
		}
		o.Purpose = leg.purpose
		if o.TriggerPrice == 0 {
			o.TriggerPrice = leg.price
		}
		out = append(out, o)
	}
	return out, nil
}

// legsTurn waits until nothing else is changing the targets and stops on one
// market, and hands back what lets the next change go.
//
// Changing them is a read, a cancel and a place, and two changes interleaved
// read the same resting stop. The first withdrew it; the second asked to
// withdraw it too, was told it was already gone, and refused to change
// anything. Dragging a stop twice in quick succession did exactly that on the
// live account. In turn, the second reads the stop the first one placed.
//
// Per market, so a stop moving on one never waits behind another.
func (t *Trader) legsTurn(sym domain.Symbol) func() {
	t.legsMu.Lock()
	if t.legsLocks == nil {
		t.legsLocks = map[domain.Symbol]*sync.Mutex{}
	}
	l := t.legsLocks[sym]
	if l == nil {
		l = &sync.Mutex{}
		t.legsLocks[sym] = l
	}
	t.legsMu.Unlock()
	l.Lock()
	return l.Unlock
}

// withdrawProtection takes every resting target and stop off one symbol.
//
// The first half of "replace, not add", and shared because both callers need
// exactly it: dragging a level replaces the protection on a position, and so
// does adding to that position, which is the same act arriving from the ticket
// instead of from the chart.
//
// Read from the venue rather than from our own record: an order cancelled from
// the exchange's own app is one our ledger has not caught up with yet, and
// cancelling it again is a harmless no-op while missing one is a duplicate
// stop.
//
// An error here means nothing was withdrawn and the caller must not place.
// Placing a second stop beside one that would not cancel is how a position gets
// closed twice, and where the legs close the whole position, the second close
// opens the opposite side.
func (t *Trader) withdrawProtection(ctx context.Context, symbol domain.Symbol) error {
	held, err := t.restingProtection(ctx, symbol)
	if err != nil {
		return err
	}

	for _, o := range held {
		if _, err := t.Cancel(ctx, symbol, o.VenueOrderID, false); err != nil {
			return fmt.Errorf("%s: the existing %s on %s could not be withdrawn, so "+
				"nothing was changed: %w", t.venue, o.Purpose, symbol, err)
		}
	}
	return nil
}

// protectiveLeg is one standalone protective order.
//
// A position TP/SL, which closes whatever is open when it fires, at market,
// and triggers on the mark, the only price Hyperliquid's triggers watch. A
// stop triggered by the last trade is a stop that one wick on thin liquidity
// can take out at a price nobody else saw.
//
// Because the leg closes whatever is open when it triggers, a stop set on a
// position stays true when the position grows. qty is the position's, for the
// order the ledger records; the venue is sent zero, which it reads as all of it.
func protectiveLeg(purpose domain.OrderPurpose, exit domain.Side, qty, level float64) orderRequest {
	tpsl := "tp"
	if purpose == domain.PurposeSL {
		tpsl = "sl"
	}
	return orderRequest{
		side: exit, market: true, qty: qty, trigger: level, tpsl: tpsl,
		reduceOnly: true, wholePosition: true,
	}
}

// CancelAll withdraws every resting order, optionally on one symbol.
//
// The stop button's first half. Cancelling one at a time, over what was
// actually read back, means the call withdraws exactly what was resting.
//
// Errors are collected rather than returned on the first one. The point of this
// call is to leave as little resting as possible, and stopping half way because
// one order had already filled would leave the rest in place.
func (t *Trader) CancelAll(ctx context.Context, sym domain.Symbol) ([]domain.Order, error) {
	open, err := t.OpenOrders(ctx)
	if err != nil {
		return nil, fmt.Errorf("%s: reading resting orders: %w", t.venue, err)
	}

	var (
		done   []domain.Order
		failed int
		last   error
	)
	for _, o := range open {
		if sym != "" && o.Symbol != sym {
			continue
		}
		// The list above includes trigger orders: a stop button that left the
		// stop entries resting would be the one failure it exists to prevent.
		out, err := t.Cancel(ctx, o.Symbol, o.VenueOrderID, o.TriggerPrice > 0)
		if err != nil {
			failed++
			last = err
			t.log.Warn("could not cancel", "symbol", o.Symbol, "id", o.VenueOrderID, "err", err)
			continue
		}
		done = append(done, out)
	}
	if failed > 0 {
		return done, fmt.Errorf("%s: %d of %d orders could not be cancelled: %w",
			t.venue, failed, failed+len(done), last)
	}
	return done, nil
}

// restingProtection is every target and stop resting on one symbol.
//
// Read from the venue rather than from our own record: an order cancelled from
// the exchange's own app is one our ledger has not caught up with yet, and
// cancelling it again is a harmless no-op while missing one is a duplicate
// stop. Asked for the one symbol, which is the cheaper request and names the
// market outright.
func (t *Trader) restingProtection(ctx context.Context, symbol domain.Symbol) ([]domain.Order, error) {
	open, err := t.OpenOrdersFor(ctx, symbol)
	if err != nil {
		return nil, fmt.Errorf("%s: reading resting orders before changing the TP and SL: %w", t.venue, err)
	}
	out := make([]domain.Order, 0, 2)
	for _, o := range open {
		if o.Symbol != symbol {
			continue
		}
		if o.Purpose != domain.PurposeTP && o.Purpose != domain.PurposeSL {
			continue
		}
		out = append(out, o)
	}
	return out, nil
}

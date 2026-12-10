package propr

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/url"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/exchange/orderkit"
)

func sizeOf(in domain.Instrument, qty float64) string {
	return hyperliquid.SizeWire(qty, in.QtyDp)
}

func priceOf(in domain.Instrument, px float64) string {
	return hyperliquid.PriceWire(px, in.QtyDp)
}

// positionSideOf is the half of Propr's book an order works on.
func positionSideOf(s domain.Side) string {
	if s == domain.Sell {
		return "short"
	}
	return "long"
}

// base is the request fields every order shares.
func (t *Trader) base(acct, coin string, in domain.Instrument) orderRequest {
	return orderRequest{
		AccountID: acct, Exchange: "hyperliquid", ProductType: "perp",
		Asset: coin, Base: coin, Quote: settle, TimeInForce: "GTC",
	}
}

// openPosition is the position held on one coin, if any. Propr can hold a long
// and a short at once; this terminal shows the larger, see Positions.
func (t *Trader) openPosition(ctx context.Context, acct, coin string) (wirePosition, bool, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wirePosition]
	q := url.Values{"asset": {coin}, "status": {"open"}, "limit": {"20"}}
	if err := t.api.do(cctx, "GET", "/accounts/"+acct+"/positions?"+q.Encode(), nil, &resp); err != nil {
		return wirePosition{}, false, err
	}
	var best wirePosition
	found := false
	for _, p := range resp.Data {
		if p.Asset != coin || num(p.Quantity) == 0 {
			continue
		}
		if !found || num(p.Quantity) > num(best.Quantity) {
			best, found = p, true
		}
	}
	return best, found, nil
}

// send posts orders and returns what Propr made of them.
func (t *Trader) send(ctx context.Context, acct string, req ordersRequest) ([]wireOrder, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp struct {
		Data []wireOrder `json:"data"`
	}
	if err := t.api.do(cctx, "POST", "/accounts/"+acct+"/orders", req, &resp); err != nil {
		return nil, err
	}
	if len(resp.Data) == 0 {
		return nil, errors.New("propr: the order was accepted but nothing came back for it")
	}
	return resp.Data, nil
}

// Place sends one order.
//
// One-way on top of Propr's two-sided book. An order against the side that is
// open goes out reduce-only on that side, which is what selling a long means
// here; one bigger than the position would close it and open the other way,
// which Propr can only do as a second, separate position, so it is refused
// with the words to do it in two steps.
//
// The bracket goes with a market entry only, placed on the position the entry
// just made. On a limit it is a plan the account places when the entry fills,
// the same as on Hyperliquid, see Account.protectOnFill.
func (t *Trader) Place(ctx context.Context, req domain.PlaceOrder) (domain.Order, []domain.Order, error) {
	in, coin, err := t.market(ctx, req.Symbol)
	if err != nil {
		return domain.Order{}, nil, err
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return domain.Order{}, nil, err
	}
	qty := hyperliquid.WireFloat(sizeOf(in, req.Qty))
	if qty <= 0 {
		return domain.Order{}, nil, fmt.Errorf("propr: the smallest size on %s is %g %s",
			req.Symbol, math.Max(in.MinQty, in.StepSize), in.Base)
	}

	held, has, err := t.openPosition(ctx, acct, coin)
	if err != nil {
		return domain.Order{}, nil, err
	}

	o := t.base(acct, coin, in)
	o.IntentID = intentOf(req.ClientOrderID)
	o.Side = string(req.Side)
	o.Quantity = sizeOf(in, req.Qty)
	o.PositionSide = positionSideOf(req.Side)
	o.ReduceOnly = req.ReduceOnly

	if has {
		heldSide := domain.Buy
		if held.PositionSide == "short" {
			heldSide = domain.Sell
		}
		if req.Side != heldSide {
			if !req.ReduceOnly && qty > num(held.Quantity)*(1+1e-9) {
				return domain.Order{}, nil, exchange.Declined{Msg: fmt.Sprintf(
					"Propr cannot turn a %s into a %s in one order. Close the %s %s first, then open the %s.",
					held.PositionSide, positionSideOf(req.Side), held.Quantity, in.Base, positionSideOf(req.Side))}
			}
			o.ReduceOnly = true
			o.PositionSide = held.PositionSide
			// A stop against the open side closes it, which Propr takes only
			// with the position named.
			o.PositionID = held.PositionID
		}
	}

	// The leverage the ticket sized this order at, before anything else, held
	// stops included. It was set after the hold below, so a breakout entry
	// sized at 2x was sent at its level as a market order at whatever Propr
	// already had, and at 1x that is twice the margin the size was worked out
	// from: "insufficient balance" at the level, with nothing to be done.
	if req.Leverage > 0 && !o.ReduceOnly {
		if err := t.SetLeverage(ctx, req.Symbol, req.Leverage); err != nil {
			// Not fatal, as on Hyperliquid: the order is valid at the leverage
			// already set.
			t.log.Warn("leverage not changed", "symbol", req.Symbol, "err", err)
		}
	}

	// A stop that would open or add to a position: a breakout entry, which
	// Propr does not have. Held here until its level, see held.go.
	if req.Type == domain.Stop && !o.ReduceOnly {
		if req.TriggerPrice <= 0 {
			return domain.Order{}, nil, errors.New("a stop entry needs a trigger price")
		}
		return t.hold(req.Symbol, coin, in, req), nil, nil
	}

	switch req.Type {
	case domain.Limit:
		if req.Price <= 0 {
			return domain.Order{}, nil, errors.New("a limit order needs a price")
		}
		o.Type, o.Price = "limit", priceOf(in, req.Price)
	case domain.Stop:
		if req.TriggerPrice <= 0 {
			return domain.Order{}, nil, errors.New("a stop entry needs a trigger price")
		}
		o.Type, o.TriggerPrice = "stop_market", priceOf(in, req.TriggerPrice)
	default:
		o.Type, o.TimeInForce = "market", "IOC"
	}

	got, err := t.send(ctx, acct, ordersRequest{Orders: []orderRequest{o}})
	switch {
	case isCode(err, codeIdempotency):
		// Sent before, and taken: this is a retry of an order that went
		// through. What was made of it is the answer.
		found, ferr := t.byIntent(ctx, acct, o.IntentID)
		if ferr != nil {
			return domain.Order{}, nil, err
		}
		got, err = []wireOrder{found}, nil
	case req.Type == domain.Stop && (isCode(err, codeConditionalNeed) || isCode(err, codeNoPosition)):
		// A stop that would open a position: Propr only takes a stop on one
		// that is open. Probed live, it refuses with 13065.
		return domain.Order{}, nil, exchange.Declined{Msg: "Propr has no stop entries: a stop there only " +
			"closes an open position. Open with a limit or a market order instead."}
	}
	if err != nil {
		return domain.Order{}, nil, err
	}

	entry := got[0].domain()
	entry.Purpose = domain.PurposeEntry
	if entry.ClientOrderID == "" {
		entry.ClientOrderID = req.ClientOrderID
	}
	if o.ReduceOnly && !req.ReduceOnly {
		entry.Purpose = domain.PurposeClose
	}

	var legs []domain.Order
	if req.Type == domain.Market && (req.TakeProfit > 0 || req.StopLoss > 0) {
		legs = t.bracketAfter(ctx, acct, coin, req)
	}
	return entry, legs, nil
}

// bracketAfter puts the target and the stop on the position a market entry
// just made or added to. A leg that will not place comes back rejected, so the
// person is told the position is unprotected rather than left to find out.
func (t *Trader) bracketAfter(ctx context.Context, acct, coin string, req domain.PlaceOrder) []domain.Order {
	var pos wirePosition
	var has bool
	// A market fill reaches the position list within a moment; probed at
	// well under a second.
	for i := 0; i < 5; i++ {
		var err error
		pos, has, err = t.openPosition(ctx, acct, coin)
		if err == nil && has {
			break
		}
		time.Sleep(300 * time.Millisecond)
	}
	if !has {
		return []domain.Order{{
			Venue: t.venue, Symbol: req.Symbol, Purpose: domain.PurposeSL,
			Side: req.Side.Opposite(), Type: domain.Market, TriggerPrice: req.StopLoss,
			Status: domain.StatusRejected, AtMS: time.Now().UnixMilli(),
			RejectReason: "the position did not appear, so its TP/SL was not placed",
		}}
	}
	side := domain.Buy
	if pos.PositionSide == "short" {
		side = domain.Sell
	}
	legs, err := t.Protect(ctx, domain.Protection{
		Symbol: req.Symbol, Side: side, Qty: num(pos.Quantity),
		TakeProfit: req.TakeProfit, StopLoss: req.StopLoss,
	})
	if err != nil {
		return []domain.Order{{
			Venue: t.venue, Symbol: req.Symbol, Purpose: domain.PurposeSL,
			Side: side.Opposite(), Type: domain.Market, TriggerPrice: req.StopLoss,
			Status: domain.StatusRejected, AtMS: time.Now().UnixMilli(), RejectReason: err.Error(),
		}}
	}
	return legs
}

// byIntent finds an order by the intentId it was sent with, among the latest.
func (t *Trader) byIntent(ctx context.Context, acct, intent string) (wireOrder, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wireOrder]
	if err := t.api.do(cctx, "GET", "/accounts/"+acct+"/orders?limit=100", nil, &resp); err != nil {
		return wireOrder{}, err
	}
	for _, o := range resp.Data {
		if o.IntentID == intent {
			return o, nil
		}
	}
	return wireOrder{}, fmt.Errorf("propr: no order sent as %s among the latest", intent)
}

// byID reads one order by Propr's id.
func (t *Trader) byID(ctx context.Context, acct, id string) (wireOrder, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wireOrder]
	if err := t.api.do(cctx, "GET", "/accounts/"+acct+"/orders?orderId="+url.QueryEscape(id), nil, &resp); err != nil {
		return wireOrder{}, err
	}
	for _, o := range resp.Data {
		if o.OrderID == id {
			return o, nil
		}
	}
	return wireOrder{}, fmt.Errorf("propr: no order %s on this account", id)
}

// Cancel withdraws one order. Propr cancels any order by its id.
func (t *Trader) Cancel(ctx context.Context, sym domain.Symbol, venueOrderID string, _ bool) (domain.Order, error) {
	if isHeld(venueOrderID) {
		return t.heldCancel(sym, venueOrderID)
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return domain.Order{}, err
	}
	cctx, cancel := t.call(ctx)
	defer cancel()
	var o wireOrder
	err = t.api.do(cctx, "POST", "/accounts/"+acct+"/orders/"+url.PathEscape(venueOrderID)+"/cancel", nil, &o)
	if isCode(err, codeStatusInvalid) {
		return domain.Order{}, fmt.Errorf("propr: cancelling %s: the order is no longer on the book "+
			"(it filled, or was already cancelled)", venueOrderID)
	}
	if err != nil {
		return domain.Order{}, fmt.Errorf("propr: cancelling %s: %w", venueOrderID, err)
	}
	if o.OrderID == "" {
		return domain.Order{Venue: t.venue, Symbol: sym, VenueOrderID: venueOrderID,
			Purpose: domain.PurposeEntry, Status: domain.StatusCanceled}, nil
	}
	return o.domain(), nil
}

// Order reads one order, by Propr's id or, after a timeout left us without
// one, by the client id it was sent under.
func (t *Trader) Order(ctx context.Context, sym domain.Symbol, venueOrderID, clientOrderID string) (domain.Order, error) {
	if isHeld(venueOrderID) {
		return t.heldOrder(ctx, sym, venueOrderID)
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return domain.Order{}, err
	}
	var o wireOrder
	if venueOrderID != "" {
		o, err = t.byID(ctx, acct, venueOrderID)
	} else {
		o, err = t.byIntent(ctx, acct, intentOf(clientOrderID))
	}
	if err != nil {
		return domain.Order{}, err
	}
	return o.domain(), nil
}

// AccountOpenOrders is everything waiting: resting entries, and targets and
// stops, including legs still pending an entry.
func (t *Trader) AccountOpenOrders(ctx context.Context) ([]domain.Order, error) {
	acct, err := t.accountID(ctx)
	if err != nil {
		return nil, err
	}
	raw, err := t.liveOrders(ctx, acct)
	if err != nil {
		return nil, err
	}
	out := make([]domain.Order, 0, len(raw))
	for _, o := range raw {
		out = append(out, o.domain())
	}
	return append(out, t.heldOpen()...), nil
}

func (t *Trader) liveOrders(ctx context.Context, acct string) ([]wireOrder, error) {
	var out []wireOrder
	for _, st := range []string{"open", "pending", "partially_filled"} {
		cctx, cancel := t.call(ctx)
		var resp page[wireOrder]
		err := t.api.do(cctx, "GET", "/accounts/"+acct+"/orders?status="+st+"&limit="+pageSize, nil, &resp)
		cancel()
		if err != nil {
			return nil, err
		}
		out = append(out, resp.Data...)
	}
	return out, nil
}

func (t *Trader) OpenOrdersFor(ctx context.Context, sym domain.Symbol) ([]domain.Order, error) {
	all, err := t.AccountOpenOrders(ctx)
	if err != nil {
		return nil, err
	}
	out := all[:0]
	for _, o := range all {
		if o.Symbol == sym {
			out = append(out, o)
		}
	}
	return out, nil
}

func (t *Trader) ListsWholeAccount() bool { return true }

// MyTrades is the fills on one market since a time, newest first as Propr
// lists them.
func (t *Trader) MyTrades(ctx context.Context, sym domain.Symbol, sinceMS int64) ([]domain.Fill, error) {
	acct, err := t.accountID(ctx)
	if err != nil {
		return nil, err
	}
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wireTrade]
	if err := t.api.do(cctx, "GET", "/accounts/"+acct+"/trades?limit="+pageSize, nil, &resp); err != nil {
		return nil, err
	}
	var out []domain.Fill
	for _, tr := range resp.Data {
		f := tr.domain()
		if f.Symbol == sym && f.AtMS >= sinceMS {
			out = append(out, f)
		}
	}
	return out, nil
}

// Protect makes the target and the stop on one position match what was asked.
// The same rules as Hyperliquid's: only what changed is replaced, every
// withdrawal before any placement, and a leg that will not place comes back
// rejected rather than failing the call. See the Hyperliquid trader's Protect
// for why each.
func (t *Trader) Protect(ctx context.Context, p domain.Protection) ([]domain.Order, error) {
	if p.Symbol == "" {
		return nil, errors.New("propr: a TP or SL needs a symbol")
	}
	in, coin, err := t.market(ctx, p.Symbol)
	if err != nil {
		return nil, err
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return nil, err
	}

	done := t.legsTurn(p.Symbol)
	defer done()

	pos, has, err := t.openPosition(ctx, acct, coin)
	if err != nil {
		return nil, err
	}
	if !has {
		return nil, fmt.Errorf("propr: there is no open position in %s to set a TP or SL on", p.Symbol)
	}

	live, err := t.liveOrders(ctx, acct)
	if err != nil {
		return nil, err
	}
	var held []domain.Order
	for _, o := range live {
		if o.Asset == coin && o.isLeg() {
			held = append(held, o.domain())
		}
	}

	type step struct {
		price   float64
		purpose domain.OrderPurpose
		place   bool
	}
	var steps []step
	var withdraw []domain.Order
	for _, leg := range []struct {
		price   float64
		purpose domain.OrderPurpose
	}{{p.TakeProfit, domain.PurposeTP}, {p.StopLoss, domain.PurposeSL}} {
		want := 0.0
		if leg.price > 0 {
			want = hyperliquid.WireFloat(priceOf(in, leg.price))
		}
		cancel, place := orderkit.LegPlan(held, leg.purpose, want)
		withdraw = append(withdraw, cancel...)
		steps = append(steps, step{price: leg.price, purpose: leg.purpose, place: place})
	}
	for _, o := range withdraw {
		if _, err := t.Cancel(ctx, p.Symbol, o.VenueOrderID, true); err != nil {
			return nil, fmt.Errorf("propr: the existing %s on %s could not be withdrawn, so "+
				"nothing was changed: %w", o.Purpose, p.Symbol, err)
		}
	}

	exit := domain.Sell
	if pos.PositionSide == "short" {
		exit = domain.Buy
	}
	out := make([]domain.Order, 0, 2)
	for _, s := range steps {
		if !s.place {
			continue
		}
		o := t.base(acct, coin, in)
		o.IntentID = newIntent()
		o.PositionID = pos.PositionID
		o.Side = string(exit)
		o.PositionSide = pos.PositionSide
		o.Quantity = pos.Quantity
		o.TriggerPrice = priceOf(in, s.price)
		o.ReduceOnly, o.ClosePosition = true, true
		o.Type = "stop_market"
		if s.purpose == domain.PurposeTP {
			o.Type = "take_profit_market"
		}
		got, err := t.send(ctx, acct, ordersRequest{Orders: []orderRequest{o}})
		if err != nil {
			t.log.Error("PROTECTION NOT PLACED, the position may be unprotected",
				"symbol", p.Symbol, "leg", s.purpose, "err", err)
			out = append(out, domain.Order{
				Venue: t.venue, Symbol: p.Symbol, Purpose: s.purpose,
				Side: exit, Type: domain.Market, TriggerPrice: s.price,
				Status: domain.StatusRejected, RejectReason: err.Error(),
				AtMS: time.Now().UnixMilli(),
			})
			continue
		}
		d := got[0].domain()
		d.Purpose = s.purpose
		out = append(out, d)
	}
	return out, nil
}

// AmendProtection is Protect sized from the entry, as on Hyperliquid. The
// caller only asks once the position exists.
func (t *Trader) AmendProtection(ctx context.Context, a domain.BracketAmend) ([]domain.Order, error) {
	return t.Protect(ctx, domain.Protection{
		Symbol: a.Symbol, Side: a.Side, Qty: a.Qty,
		TakeProfit: a.TakeProfit, StopLoss: a.StopLoss,
	})
}

// AmendOrder moves or resizes a resting order. Propr has no modify, so it is a
// cancel and a new order: there is a moment with nothing on the book, and the
// order loses its place in the queue. If the cancel finds the order already
// filled, nothing new is placed and the order is returned as it stands.
//
// The new order keeps the old one's client id on this side, so the ledger row
// carries on; Propr knows it by a fresh intent, since the old one is spent.
func (t *Trader) AmendOrder(ctx context.Context, a domain.OrderAmend) (domain.Order, error) {
	if a.VenueOrderID == "" {
		return domain.Order{}, errors.New("propr: that order has no exchange id yet, so there is nothing to move")
	}
	if isHeld(a.VenueOrderID) {
		return t.heldAmend(ctx, a)
	}
	in, coin, err := t.market(ctx, a.Symbol)
	if err != nil {
		return domain.Order{}, err
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return domain.Order{}, err
	}
	cur, err := t.byID(ctx, acct, a.VenueOrderID)
	if err != nil {
		return domain.Order{}, err
	}
	if !cur.live() {
		return cur.domain(), nil
	}
	if cur.isLeg() {
		return domain.Order{}, exchange.Declined{Msg: "Move a target or a stop by dragging its level."}
	}

	o := t.base(acct, coin, in)
	o.IntentID = newIntent()
	o.Type, o.Side, o.PositionSide = cur.Type, cur.Side, cur.PositionSide
	o.TimeInForce = "GTC"
	o.ReduceOnly, o.ClosePosition = cur.ReduceOnly, cur.ClosePosition
	if cur.PositionID != nil {
		o.PositionID = *cur.PositionID
	}
	left := num(cur.Quantity) - num(cur.CumulativeQuantity)
	if a.Qty > 0 {
		left = a.Qty - num(cur.CumulativeQuantity)
	}
	if left <= 0 {
		return domain.Order{}, exchange.Declined{Msg: "That size is no more than has already filled."}
	}
	o.Quantity = sizeOf(in, left)
	if cur.Price != nil {
		o.Price = *cur.Price
	}
	if a.Price > 0 {
		o.Price = priceOf(in, a.Price)
	}
	if cur.TriggerPrice != nil {
		o.TriggerPrice = *cur.TriggerPrice
	}
	if a.TriggerPrice > 0 {
		o.TriggerPrice = priceOf(in, a.TriggerPrice)
	}

	if _, err := t.Cancel(ctx, a.Symbol, a.VenueOrderID, false); err != nil {
		if now, rerr := t.byID(ctx, acct, a.VenueOrderID); rerr == nil && !now.live() {
			return now.domain(), nil
		}
		return domain.Order{}, err
	}
	got, err := t.send(ctx, acct, ordersRequest{Orders: []orderRequest{o}})
	if err != nil {
		return domain.Order{}, fmt.Errorf("propr: the order was cancelled to move it, and the new one "+
			"was refused, so nothing is resting now: %w", err)
	}
	out := got[0].domain()
	out.ClientOrderID = a.ClientOrderID
	if out.ClientOrderID == "" {
		out.ClientOrderID = coidOf(cur.IntentID)
	}
	out.Purpose = domain.PurposeEntry
	return out, nil
}

// legsTurn serialises changes to one market's target and stop. See the
// Hyperliquid trader's legsTurn for the race it closes.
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

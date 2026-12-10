package trader

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Cancel withdraws one order.
//
// `trigger` says the order is a conditional one, a stop entry or an exit,
// which is passed on as the order path knows it. Hyperliquid cancels any order
// by its id, trigger or not.
func (t *Trader) Cancel(ctx context.Context, sym domain.Symbol, venueOrderID string, trigger bool) (domain.Order, error) {
	m, err := t.resolve(ctx, sym)
	if err != nil {
		return domain.Order{}, err
	}
	oid, err := strconv.ParseInt(venueOrderID, 10, 64)
	if err != nil {
		return domain.Order{}, fmt.Errorf("%s: order id %q is not a number", t.venue, venueOrderID)
	}
	cctx, cancel := t.call(ctx)
	defer cancel()

	if _, err := t.hl.send(cctx, hyperliquid.CancelAction{
		Type: "cancel", Cancels: []hyperliquid.CancelWire{{Asset: m.asset, Oid: int(oid)}},
	}); err != nil {
		return domain.Order{}, fmt.Errorf("%s: cancelling %s: %w", t.venue, venueOrderID, err)
	}
	return domain.Order{
		Venue: t.venue, Symbol: sym, VenueOrderID: venueOrderID,
		Purpose: domain.PurposeEntry, Status: domain.StatusCanceled,
	}, nil
}

// Order fetches one order's current state, which is how an unknown outcome is
// settled after a timeout.
//
// After a timeout there is no venue id, only the one we chose. The venue looks
// an order up by either, which is the second reason the client order id exists
// at all. Trigger orders are in the same lookup, so there is no second place
// to ask.
func (t *Trader) Order(ctx context.Context, sym domain.Symbol, venueOrderID, clientOrderID string) (domain.Order, error) {
	if _, err := t.resolve(ctx, sym); err != nil {
		return domain.Order{}, err
	}
	var id any = "0x" + strings.TrimPrefix(strings.ToLower(clientOrderID), "0x")
	if venueOrderID != "" {
		oid, err := strconv.ParseInt(venueOrderID, 10, 64)
		if err != nil {
			return domain.Order{}, fmt.Errorf("%s: order id %q is not a number", t.venue, venueOrderID)
		}
		id = oid
	}
	var resp struct {
		Status string                  `json:"status"`
		Order  hyperliquid.OrderRecord `json:"order"`
	}
	if err := t.hlInfo(ctx, 2, map[string]any{"type": "orderStatus", "oid": id}, &resp); err != nil {
		return domain.Order{}, fmt.Errorf("%s: fetching order: %w", t.venue, err)
	}
	// The one answer that means the venue has never heard of it, worded the
	// way the reconciler recognises: see account.isNotFound.
	if resp.Status == "unknownOid" {
		return domain.Order{}, fmt.Errorf("%s: order not found", t.venue)
	}
	return resp.Order.Domain(), nil
}

// OpenOrders lists everything resting.
func (t *Trader) OpenOrders(ctx context.Context) ([]domain.Order, error) {
	return t.OpenOrdersFor(ctx, "")
}

// OpenOrdersFor is the same listing, optionally narrowed to one market. One
// request has every market and every trigger order of one exchange in it, so
// narrowing is done here, and a market is asked of its own exchange alone.
func (t *Trader) OpenOrdersFor(ctx context.Context, sym domain.Symbol) ([]domain.Order, error) {
	dexes := t.dexes()
	if sym != "" {
		dexes = []string{dexOfSymbol(sym)}
	}
	out := []domain.Order{}
	for _, dex := range dexes {
		req := map[string]any{"type": "frontendOpenOrders"}
		if dex != "" {
			req["dex"] = dex
		}
		var list []hyperliquid.OpenOrder
		if err := t.hlInfo(ctx, 20, req, &list); err != nil {
			return nil, fmt.Errorf("%s: open orders: %w", t.venue, err)
		}
		for _, o := range list {
			d := o.Domain()
			if sym == "" || d.Symbol == sym {
				out = append(out, d)
			}
		}
	}
	return out, nil
}

// dexOfSymbol is the exchange a symbol's market lists on: the lower cased
// part before the colon, "" for the main list.
func dexOfSymbol(sym domain.Symbol) string {
	s := string(sym)
	if i := strings.IndexByte(s, ':'); i > 0 {
		return strings.ToLower(s[:i])
	}
	return ""
}

// MyTrades lists our fills since a point in time.
//
// This is the repair for a gap in the private stream. A position opened and
// closed while the socket was down leaves no open order behind, so a snapshot
// cannot find it; only the trade history can.
func (t *Trader) MyTrades(ctx context.Context, sym domain.Symbol, sinceMS int64) ([]domain.Fill, error) {
	return t.hlMyTrades(ctx, sym, sinceMS)
}

// ListsWholeAccount reports whether one unnarrowed listing of open orders is
// the whole account. On Hyperliquid it is, one request with every market and
// every trigger order in it.
func (t *Trader) ListsWholeAccount() bool { return true }

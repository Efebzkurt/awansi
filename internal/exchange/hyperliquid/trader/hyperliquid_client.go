package trader

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/httpx"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// hlClient is one account's connection to Hyperliquid: the host, the account
// every read is made for, and the agent that signs for it.
//
// Reads are a POST to /info and signed actions a POST to /exchange, both in
// the venue's own shapes, built and signed in internal/exchange/hyperliquid.
type hlClient struct {
	base string
	http *http.Client
	// user is the account address, which every read is made for, and signer
	// the address the key signs as, the agent's.
	user   string
	signer string
	ex     *hyperliquid.Exchange
}

func newHLClient(sec secrets.Secret, sandbox bool) (*hlClient, error) {
	user, err := HyperliquidAddress(sec)
	if err != nil {
		return nil, err
	}
	keyHex, err := HyperliquidKey(sec)
	if err != nil {
		return nil, err
	}
	key, err := hyperliquid.AgentKey(keyHex)
	if err != nil {
		return nil, err
	}
	base := hyperliquid.APIBase
	if sandbox {
		base = hyperliquid.TestnetAPIBase
	}
	if hyperliquidAPI != "" {
		base = hyperliquidAPI
	}
	return &hlClient{
		base: base, http: &http.Client{Timeout: 30 * time.Second},
		user: user, signer: hyperliquid.KeyAddress(key),
		ex: hyperliquid.NewExchange(base, key, !sandbox),
	}, nil
}

// info asks /info one question and decodes the answer. Charging the budget is
// the caller's, at the weight of what it asks.
func (c *hlClient) info(ctx context.Context, req any, out any) error {
	raw, err := json.Marshal(req)
	if err != nil {
		return err
	}
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+"/info", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	r.Header.Set("Content-Type", "application/json")
	return answered(httpx.DoJSON(c.http, r, out, "hyperliquid"))
}

// send signs and posts one action.
func (c *hlClient) send(ctx context.Context, action any) (hyperliquid.Answer, error) {
	ans, err := c.ex.Send(ctx, action)
	return ans, answered(err)
}

// answered marks an error that came from the deadline passing as the venue not
// answering, which for an order means "unknown" rather than "failed": a
// rejected order did not happen, and one that went unanswered may be resting
// on the book. The deadline stays in the chain, so errors.Is sees both.
func answered(err error) error {
	if err != nil && errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("%w: %w", ErrNoAnswer, err)
	}
	return err
}

// orderRequest is one order as this package asks Hyperliquid for it.
type orderRequest struct {
	side domain.Side
	// market crosses the book at once: a limit priced through it, sent
	// immediate-or-cancel, or for a trigger order, one that fires at market.
	market bool
	// qty is in base units, which on Hyperliquid is what the venue sizes in.
	qty float64
	// price is a limit's level. For a market order it is the reference the
	// limit is priced through from, and zero reads the touch for it.
	price float64
	// trigger makes it a trigger order, watching the mark. tpsl says which
	// kind: "tp" or "sl". A stop entry is an "sl" that does not reduce.
	trigger    float64
	tpsl       string
	reduceOnly bool
	// wholePosition is a position TP/SL: it closes whatever is open when it
	// fires, sent sized zero, which the venue reads as all of it.
	wholePosition bool
	// cloid is this terminal's id for it, thirty-two hex digits.
	cloid string
}

// wire is the order as the action carries it, rounded the venue's way.
//
// A market order has no price of its own on Hyperliquid: it is a limit priced
// to cross, from its reference. A stop's reference is its trigger, since it
// fills after the market reaches the trigger: read off the touch instead, a
// buy stop at 90,000 placed with the market at 83,000 went out limited at
// 87,150, and once it triggered could never fill.
func (t *Trader) wire(ctx context.Context, m market, o orderRequest) (hyperliquid.OrderWire, error) {
	isBuy := o.side == domain.Buy
	w := hyperliquid.OrderWire{Asset: m.asset, IsBuy: isBuy, ReduceOnly: o.reduceOnly}
	if o.market {
		ref := o.price
		if ref <= 0 && o.trigger > 0 {
			ref = o.trigger
		}
		if ref <= 0 {
			px, err := t.touch(ctx, m, o.side)
			if err != nil {
				return w, fmt.Errorf("hyperliquid: no price to send a market order against: %w", err)
			}
			ref = px
		}
		w.Price = hyperliquid.SlippedPriceWire(ref, isBuy, m.szDecimals)
	} else {
		if o.price <= 0 {
			return w, errors.New("a limit order needs a price")
		}
		w.Price = hyperliquid.PriceWire(o.price, m.szDecimals)
	}
	w.Size = hyperliquid.SizeWire(o.qty, m.szDecimals)
	if o.wholePosition {
		w.Size = "0"
	}
	if o.trigger > 0 {
		w.Type.Trigger = &hyperliquid.TriggerWire{
			IsMarket: o.market, TriggerPx: hyperliquid.PriceWire(o.trigger, m.szDecimals), Tpsl: o.tpsl,
		}
	} else {
		tif := "Gtc"
		if o.market {
			tif = "Ioc"
		}
		w.Type.Limit = &hyperliquid.LimitWire{Tif: tif}
	}
	if o.cloid != "" {
		w.Cloid = "0x" + strings.TrimPrefix(strings.ToLower(o.cloid), "0x")
	}
	return w, nil
}

// placeOne sends one order and reads back the order it became.
func (t *Trader) placeOne(ctx context.Context, m market, o orderRequest) (domain.Order, error) {
	// A protective leg sent without an id would be answered with no order id
	// either, and be untraceable until the next listing.
	if o.wholePosition && o.cloid == "" {
		o.cloid = newCloid()
	}
	w, err := t.wire(ctx, m, o)
	if err != nil {
		return domain.Order{}, err
	}
	grouping := "na"
	if o.wholePosition {
		grouping = "positionTpsl"
	}
	ans, err := t.hl.send(ctx, hyperliquid.OrderAction{
		Type: "order", Orders: []hyperliquid.OrderWire{w}, Grouping: grouping,
	})
	if err != nil {
		return domain.Order{}, err
	}
	if len(ans.Statuses) == 0 {
		return domain.Order{}, errors.New("hyperliquid answered the order with no status")
	}
	return t.sentOrder(m, o, w, hyperliquid.ReadStatus(ans.Statuses[0])), nil
}

// sentOrder is the order as it was asked for, with what the venue said.
//
// Hyperliquid answers an order with its id and little else, {"resting":
// {"oid": ...}} or "waitingForTrigger", and the account stream never sends an
// open order's details. So what was sent is what the browser draws until the
// next listing: without it, a resting limit sat in the blotter with no price
// and a size of zero, and the chart drew no line for it.
//
// Only a limit's price is its level. A market order's is the limit it crosses
// at, and a trigger order's is its trigger. A trigger order that does not
// reduce is a stop entry, whatever kind of trigger it is sent as.
func (t *Trader) sentOrder(m market, o orderRequest, w hyperliquid.OrderWire, st hyperliquid.Status) domain.Order {
	out := domain.Order{
		Venue: t.venue, Symbol: m.inst.Symbol, Side: o.side, Type: domain.Limit,
		Qty: hyperliquid.WireFloat(hyperliquid.SizeWire(o.qty, m.szDecimals)), ReduceOnly: o.reduceOnly,
		ClientOrderID: strings.TrimPrefix(strings.ToLower(w.Cloid), "0x"),
		Purpose:       domain.PurposeEntry, Status: domain.StatusUnknown,
		AtMS: time.Now().UnixMilli(),
	}
	if o.market {
		out.Type = domain.Market
	} else {
		out.Price = hyperliquid.WireFloat(w.Price)
	}
	if w.Type.Trigger != nil {
		out.TriggerPrice = hyperliquid.WireFloat(w.Type.Trigger.TriggerPx)
		switch {
		case !o.reduceOnly && !o.wholePosition:
			out.Type, out.Price = domain.Stop, 0
		case o.tpsl == "tp":
			out.Purpose = domain.PurposeTP
		default:
			out.Purpose = domain.PurposeSL
		}
	}
	switch {
	case st.Resting:
		out.Status = domain.StatusOpen
	case st.Filled:
		out.Status = domain.StatusFilled
		out.FilledQty = hyperliquid.WireFloat(st.TotalSz)
		out.AvgPrice = hyperliquid.WireFloat(st.AvgPx)
	case strings.EqualFold(st.Word, "waitingForTrigger"):
		// A trigger order the venue has accepted and is watching, which is an
		// order resting by another name.
		out.Status = domain.StatusOpen
	}
	if st.Oid > 0 {
		out.VenueOrderID = strconv.FormatInt(st.Oid, 10)
	}
	return out
}

// newCloid is a client id for an order the shared code sent without one, the
// protective legs. Hyperliquid answers those with no order id at all, and a
// leg with neither would be untraceable until the next listing.
func newCloid() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// crypto/rand does not fail on any platform this runs on; a leg with
		// no handle is still better than no leg.
		return ""
	}
	return hex.EncodeToString(b)
}

// touch is the price a market order would cross at now: the best ask for a
// buy, the best bid for a sell, from the venue's book.
func (t *Trader) touch(ctx context.Context, m market, side domain.Side) (float64, error) {
	hyperliquid.Budget.Spend(2)
	var book struct {
		Levels [][]struct {
			Px string `json:"px"`
		} `json:"levels"`
	}
	if err := t.hl.info(ctx, map[string]any{"type": "l2Book", "coin": m.coin}, &book); err != nil {
		return 0, err
	}
	if len(book.Levels) != 2 {
		return 0, errors.New("the book had no sides")
	}
	rows := book.Levels[1] // asks
	if side == domain.Sell {
		rows = book.Levels[0] // bids
	}
	if len(rows) == 0 {
		return 0, errors.New("nothing is resting on that side of the book")
	}
	px := hyperliquid.WireFloat(rows[0].Px)
	if px <= 0 {
		return 0, errors.New("the book's best price could not be read")
	}
	return px, nil
}

// modify replaces a resting limit with the order given, under the same id.
//
// Hyperliquid places a modified order post-only, whatever time in force it is
// sent with, and refuses one that would trade at once having already
// cancelled the order it replaces. Measured on the live venue: a resting buy
// dragged above the ask was gone, with nothing in its place. So a limit moved
// through the market is refused here and nothing is sent.
func (t *Trader) modify(ctx context.Context, m market, oid int64, o orderRequest) (hyperliquid.Status, error) {
	if !o.market && o.trigger == 0 && o.price > 0 {
		touch, err := t.touch(ctx, m, o.side)
		if err != nil {
			return hyperliquid.Status{}, fmt.Errorf("hyperliquid: could not read the book to move the order: %w", err)
		}
		if o.side == domain.Buy && o.price >= touch || o.side == domain.Sell && o.price <= touch {
			return hyperliquid.Status{}, exchange.Declined{Msg: fmt.Sprintf("%g is through the market (%g). "+
				"Hyperliquid would cancel the order rather than move it there, so it was left where it is. "+
				"Place a new order to trade now", o.price, touch)}
		}
	}
	w, err := t.wire(ctx, m, o)
	if err != nil {
		return hyperliquid.Status{}, err
	}
	ans, err := t.hl.send(ctx, hyperliquid.BatchModifyAction{
		Type: "batchModify", Modifies: []hyperliquid.ModifyWire{{Oid: int(oid), Order: w}},
	})
	if err != nil {
		// The market moved between the check above and the venue. Said as
		// what it is: the order is gone, not unchanged.
		if strings.Contains(err.Error(), "during modify") {
			return hyperliquid.Status{}, fmt.Errorf("hyperliquid cancelled the order instead of moving it, "+
				"because the new price would have traded at once: %w", err)
		}
		return hyperliquid.Status{}, err
	}
	if len(ans.Statuses) == 0 {
		return hyperliquid.Status{}, errors.New("hyperliquid answered the amendment with no status")
	}
	return hyperliquid.ReadStatus(ans.Statuses[0]), nil
}

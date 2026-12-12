package propr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Breakout entries, held here because Propr has none.
//
// Propr's stops only close an open position (probed 2026-12-01: a stop with no
// position behind it is refused with 13065). A stop entry, a buy above the
// market or a sell below it, is therefore kept by this trader, and sent as a
// market order the moment Propr's own mark reaches its level. The mark, not
// the last trade, as a stop on Hyperliquid watches it, and Propr's mark rather
// than anybody else's, since that is what Propr fills and judges against.
//
// Nothing about it is stored apart from the ledger row. Everything a held stop
// is, its side, level, size and client id, is in its venue order id, which the
// ledger keeps: after a restart the reconciler asks about the row, and the
// asking re-arms it (Order). While it waits it is drawn and moved like any
// stop; when it fires, the market order goes out under the row's client id,
// so the ledger row becomes that order and its bracket is placed on the fill
// as for any other entry.
//
// What it costs: it fires only while this daemon is running and reading the
// account. An account is read while a tab has it open, and for ten minutes
// after the daemon last asked about it; a held stop with a target or a stop on
// it is asked about every second its market is near the level (internal/armed),
// so that is covered with no tab open. One with no bracket fires only while
// the account is being read. And it fills at the market a moment after the
// cross, never resting on Propr's book.

const heldPrefix = "held:"

// heldStop is one breakout entry waiting for its level.
type heldStop struct {
	ID      string
	Symbol  domain.Symbol
	Coin    string
	Side    domain.Side
	Trigger string // the level, as it will be compared and was shown
	Qty     string // the size, as it will be sent
	Coid    string
	AtMS    int64

	firing bool
}

// heldID spells a held stop as its venue order id.
func heldID(side domain.Side, trigger, qty, coid string) string {
	s := "b"
	if side == domain.Sell {
		s = "s"
	}
	return heldPrefix + s + ":" + trigger + ":" + qty + ":" + coid
}

func isHeld(id string) bool { return strings.HasPrefix(id, heldPrefix) }

// parseHeld reads a held stop back out of its id.
func parseHeld(id string) (heldStop, bool) {
	if !isHeld(id) {
		return heldStop{}, false
	}
	parts := strings.Split(strings.TrimPrefix(id, heldPrefix), ":")
	if len(parts) != 4 || num(parts[1]) <= 0 || num(parts[2]) <= 0 {
		return heldStop{}, false
	}
	side := domain.Buy
	if parts[0] == "s" {
		side = domain.Sell
	} else if parts[0] != "b" {
		return heldStop{}, false
	}
	return heldStop{ID: id, Side: side, Trigger: parts[1], Qty: parts[2], Coid: parts[3]}, true
}

// handover is the update that moves the ledger row from the held id to the
// market order it became. Not finished, whatever the order is: the ledger will
// not let a finished order under one id end a row under another (the guard for
// Hyperliquid's modify), so the row takes the new id from this, and the fill
// that follows under that id ends it. What has filled rides along, which is
// what places the bracket.
func handover(d domain.Order) domain.Order {
	if d.Status.Done() {
		d.Status = domain.StatusPartial
		if d.FilledQty <= 0 {
			d.FilledQty = d.Qty
		}
	}
	return d
}

func (h heldStop) order(status domain.OrderStatus) domain.Order {
	return domain.Order{
		VenueOrderID: h.ID, ClientOrderID: h.Coid, Venue: domain.Propr, Symbol: h.Symbol,
		Purpose: domain.PurposeEntry, Side: h.Side, Type: domain.Stop,
		TriggerPrice: num(h.Trigger), Qty: num(h.Qty), Status: status, AtMS: h.AtMS,
	}
}

// crossed is whether a mark has reached the level: at or above it for a buy,
// at or below for a sell.
func (h heldStop) crossed(mark float64) bool {
	if mark <= 0 {
		return false
	}
	if h.Side == domain.Buy {
		return mark >= num(h.Trigger)
	}
	return mark <= num(h.Trigger)
}

// heldBook is a trader's held stops, and the latest marks it has heard.
type heldBook struct {
	mu    sync.Mutex
	stops map[string]*heldStop
	fired map[string]domain.Order // by held id: what each one became
	// Withdrawn, by held id. A held stop is spelled out whole in its id, so
	// anything that asks about one can rebuild it, and asking is how one is
	// re-armed after a restart. Asked after a cancel, by the reseat pass that
	// noticed it missing from the listing or by a move of its line, it came
	// back armed: a stop the person had cancelled, sending a market order at
	// its level. One this trader withdrew stays withdrawn.
	dropped map[string]bool
	marks   map[string]float64
	markAt  time.Time
}

func (b *heldBook) init() {
	if b.stops == nil {
		b.stops, b.fired, b.marks = map[string]*heldStop{}, map[string]domain.Order{}, map[string]float64{}
		b.dropped = map[string]bool{}
	}
}

// hold keeps a stop. Placing one is never sent to Propr.
func (t *Trader) hold(sym domain.Symbol, coin string, in domain.Instrument, req domain.PlaceOrder) domain.Order {
	h := heldStop{
		Symbol: sym, Coin: coin, Side: req.Side,
		Trigger: priceOf(in, req.TriggerPrice), Qty: sizeOf(in, req.Qty),
		Coid: strings.TrimPrefix(strings.ToLower(req.ClientOrderID), "0x"), AtMS: time.Now().UnixMilli(),
	}
	h.ID = heldID(h.Side, h.Trigger, h.Qty, h.Coid)
	t.held.mu.Lock()
	t.held.init()
	t.held.stops[h.ID] = &h
	t.held.mu.Unlock()
	t.log.Info("breakout entry held", "symbol", sym, "side", h.Side, "level", h.Trigger, "qty", h.Qty)
	return h.order(domain.StatusOpen)
}

// errWithdrawn is the answer about a held stop this trader has cancelled.
var errWithdrawn = errors.New("propr: that breakout entry was cancelled")

// rearm puts a held stop read back from its id under watch, after a restart.
func (t *Trader) rearm(ctx context.Context, sym domain.Symbol, id string) (*heldStop, error) {
	h, ok := parseHeld(id)
	if !ok {
		return nil, fmt.Errorf("propr: %q is not a held stop", id)
	}
	_, coin, err := t.market(ctx, sym)
	if err != nil {
		return nil, err
	}
	h.Symbol, h.Coin, h.AtMS = sym, coin, time.Now().UnixMilli()
	t.held.mu.Lock()
	defer t.held.mu.Unlock()
	t.held.init()
	if t.held.dropped[id] {
		return nil, errWithdrawn
	}
	if cur, ok := t.held.stops[id]; ok {
		return cur, nil
	}
	t.held.stops[id] = &h
	t.log.Info("breakout entry re-armed", "symbol", sym, "level", h.Trigger)
	return &h, nil
}

// heldOpen is every stop still waiting, as orders.
func (t *Trader) heldOpen() []domain.Order {
	t.held.mu.Lock()
	defer t.held.mu.Unlock()
	out := make([]domain.Order, 0, len(t.held.stops))
	for _, h := range t.held.stops {
		out = append(out, h.order(domain.StatusOpen))
	}
	return out
}

// noteMarks records Propr's latest marks and returns the stops they cross.
func (t *Trader) noteMarks(marks map[string]string) []*heldStop {
	t.held.mu.Lock()
	defer t.held.mu.Unlock()
	t.held.init()
	for coin, v := range marks {
		t.held.marks[coin] = num(v)
	}
	t.held.markAt = time.Now()
	var due []*heldStop
	for _, h := range t.held.stops {
		if !h.firing && h.crossed(t.held.marks[h.Coin]) {
			h.firing = true
			due = append(due, h)
		}
	}
	return due
}

// markFresh is how old a mark from the socket may be and still decide.
const markFresh = 5 * time.Second

// markOf is the latest mark on a coin: the socket's while it is current,
// otherwise Hyperliquid's, which Propr marks against.
func (t *Trader) markOf(ctx context.Context, coin string) float64 {
	t.held.mu.Lock()
	m, at := t.held.marks[coin], t.held.markAt
	t.held.mu.Unlock()
	if m > 0 && time.Since(at) < markFresh {
		return m
	}
	return hlMid(ctx, coin)
}

// hlMid asks Hyperliquid for one coin's mid. Only when the socket has said
// nothing lately: a light read, weight two.
func hlMid(ctx context.Context, coin string) float64 {
	body := map[string]any{"type": "allMids"}
	if i := strings.Index(coin, ":"); i > 0 {
		body["dex"] = coin[:i]
	}
	b, _ := json.Marshal(body)
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, "POST", hyperliquid.APIBase+"/info", strings.NewReader(string(b)))
	if err != nil {
		return 0
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	var mids map[string]string
	if json.NewDecoder(resp.Body).Decode(&mids) != nil {
		return 0
	}
	return num(mids[coin])
}

// fire sends a held stop as the market order it was waiting to be. The order
// goes under the stop's client id, so the ledger row carries on as that order
// and Propr takes it once however many times this is asked.
func (t *Trader) fire(ctx context.Context, h *heldStop) (domain.Order, error) {
	acct, err := t.accountID(ctx)
	if err == nil {
		var in domain.Instrument
		in, _, err = t.market(ctx, h.Symbol)
		if err == nil {
			o := t.base(acct, h.Coin, in)
			o.IntentID = intentOf(h.Coid)
			o.Type, o.TimeInForce = "market", "IOC"
			o.Side, o.PositionSide = string(h.Side), positionSideOf(h.Side)
			o.Quantity = h.Qty
			var got []wireOrder
			got, err = t.send(ctx, acct, ordersRequest{Orders: []orderRequest{o}})
			if isCode(err, codeIdempotency) {
				var found wireOrder
				if found, err = t.byIntent(ctx, acct, o.IntentID); err == nil {
					got = []wireOrder{found}
				}
			}
			if err == nil {
				d := got[0].domain()
				d.ClientOrderID, d.Purpose = h.Coid, domain.PurposeEntry
				t.held.mu.Lock()
				delete(t.held.stops, h.ID)
				t.held.fired[h.ID] = d
				t.held.mu.Unlock()
				t.log.Info("breakout entry fired", "symbol", h.Symbol, "level", h.Trigger, "order", d.VenueOrderID)
				return d, nil
			}
		}
	}
	// Not sent. Taken off rather than retried every quarter second: a level
	// that keeps failing is one the person has to hear about and decide on.
	t.held.mu.Lock()
	delete(t.held.stops, h.ID)
	t.held.mu.Unlock()
	t.log.Error("BREAKOUT ENTRY NOT SENT", "symbol", h.Symbol, "level", h.Trigger, "err", err)
	r := h.order(domain.StatusRejected)
	r.RejectReason = "the level was reached and the market order was refused: " + err.Error()
	return r, err
}

// heldCancel withdraws a held stop. Nothing was ever sent, so nothing is asked.
func (t *Trader) heldCancel(sym domain.Symbol, id string) (domain.Order, error) {
	t.held.mu.Lock()
	defer t.held.mu.Unlock()
	t.held.init()
	if d, ok := t.held.fired[id]; ok {
		return domain.Order{}, fmt.Errorf("propr: cancelling: the level was reached and it went in as %s", d.VenueOrderID)
	}
	h, ok := t.held.stops[id]
	if !ok {
		p, okp := parseHeld(id)
		if !okp {
			return domain.Order{}, errors.New("propr: that is not a held stop")
		}
		h = &p
		h.Symbol = sym
	}
	if h.firing {
		return domain.Order{}, errors.New("propr: cancelling: the level was reached and it is being sent now")
	}
	delete(t.held.stops, id)
	t.held.dropped[id] = true
	return h.order(domain.StatusCanceled), nil
}

// heldOrder answers for a held stop: what it became if it fired, else as it
// stands, firing it now if the market is already past its level. This is also
// how a stop is re-armed after a restart, when the reconciler asks.
func (t *Trader) heldOrder(ctx context.Context, sym domain.Symbol, id string) (domain.Order, error) {
	t.held.mu.Lock()
	t.held.init()
	d, fired := t.held.fired[id]
	dropped := t.held.dropped[id]
	t.held.mu.Unlock()
	if fired {
		return handover(d), nil
	}
	if dropped {
		h, _ := parseHeld(id)
		h.Symbol = sym
		return h.order(domain.StatusCanceled), nil
	}
	h, err := t.rearm(ctx, sym, id)
	if err != nil {
		return domain.Order{}, err
	}
	if mark := t.markOf(ctx, h.Coin); h.crossed(mark) {
		t.held.mu.Lock()
		if h.firing {
			t.held.mu.Unlock()
			return h.order(domain.StatusOpen), nil
		}
		h.firing = true
		t.held.mu.Unlock()
		d, err := t.fire(ctx, h)
		if err != nil {
			return d, nil
		}
		return handover(d), nil
	}
	return h.order(domain.StatusOpen), nil
}

// heldAmend moves or resizes a held stop: the same stop under a new id.
func (t *Trader) heldAmend(ctx context.Context, a domain.OrderAmend) (domain.Order, error) {
	h, err := t.rearm(ctx, a.Symbol, a.VenueOrderID)
	if err != nil {
		return domain.Order{}, err
	}
	in, _, err := t.market(ctx, a.Symbol)
	if err != nil {
		return domain.Order{}, err
	}
	t.held.mu.Lock()
	defer t.held.mu.Unlock()
	if h.firing {
		return domain.Order{}, errors.New("propr: the level was reached and it is being sent now, so it was not moved")
	}
	next := *h
	if a.TriggerPrice > 0 {
		next.Trigger = priceOf(in, a.TriggerPrice)
	} else if a.Price > 0 {
		next.Trigger = priceOf(in, a.Price)
	}
	if a.Qty > 0 {
		next.Qty = sizeOf(in, a.Qty)
	}
	next.ID = heldID(next.Side, next.Trigger, next.Qty, next.Coid)
	next.AtMS = time.Now().UnixMilli()
	delete(t.held.stops, h.ID)
	t.held.stops[next.ID] = &next
	return next.order(domain.StatusOpen), nil
}

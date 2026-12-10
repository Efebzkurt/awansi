package trader

import (
	"context"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Hyperliquid's history, read from its own records.
//
// Its shape, which the archive follows:
//
//   - Everything is account-wide. Fills, orders and funding are asked for by
//     address and never by market, so the per-market reads the archive makes
//     are all answered from one read of each per pass, see hlHistory.
//   - The limits are counts, not days. userFillsByTime reaches only the ten
//     thousand most recent fills and historicalOrders the two thousand most
//     recent orders, cancelled ones included, with no deletion after a set
//     time. A pass every six hours is far inside that for
//     anybody trading by hand.
//   - Statuses are the venue's own words, lower case, and every way an order
//     can be cancelled ends in Canceled.
//
// Figures stay the decimal strings the venue sent, and the few this side
// computes, a fill's quote amount and an order's average price, are worked out
// exactly rather than in floating point. A history tab is where somebody checks
// a fee to the last digit against the exchange's own app.

// hlHistoryFor is how long one account-wide read answers a pass's per-market
// questions.
const hlHistoryFor = 5 * time.Minute

// hlFillsPage is the most fills one userFillsByTime call returns.
const hlFillsPage = 2000

type hlHistory struct {
	mu sync.Mutex

	fillsFrom, fillsTo int64
	fillsAt            time.Time
	fills              []hyperliquid.Fill

	ordersAt time.Time
	orders   []hlHistoricalOrder
}

type hlHistoricalOrder struct {
	Order struct {
		Coin           string `json:"coin"`
		Side           string `json:"side"`
		LimitPx        string `json:"limitPx"`
		Sz             string `json:"sz"`
		Oid            int64  `json:"oid"`
		Timestamp      int64  `json:"timestamp"`
		IsTrigger      bool   `json:"isTrigger"`
		TriggerPx      string `json:"triggerPx"`
		IsPositionTpsl bool   `json:"isPositionTpsl"`
		ReduceOnly     bool   `json:"reduceOnly"`
		OrderType      string `json:"orderType"`
		OrigSz         string `json:"origSz"`
		Tif            string `json:"tif"`
		Cloid          string `json:"cloid"`
	} `json:"order"`
	Status          string `json:"status"`
	StatusTimestamp int64  `json:"statusTimestamp"`
}

// hlInfo asks /info one question as this account, charged to the IP's budget.
func (t *Trader) hlInfo(ctx context.Context, weight float64, req map[string]any, out any) error {
	user, err := t.hlUser()
	if err != nil {
		return err
	}
	req["user"] = user
	if err := hyperliquid.Budget.TakeLeaving(ctx, weight, hyperliquid.AccountReserve(ctx)); err != nil {
		return err
	}
	return t.hlPost(ctx, req, out)
}

// hlPost sends one info request and decodes the answer, under the call
// timeout.
func (t *Trader) hlPost(ctx context.Context, req map[string]any, out any) error {
	cctx, cancel := t.call(ctx)
	defer cancel()
	return t.hl.info(cctx, req, out)
}

// hlFills is every fill in [from, to], read once a pass and paged forward.
func (t *Trader) hlFills(ctx context.Context, from, to int64) ([]hyperliquid.Fill, error) {
	return t.hlFillsCovering(ctx, from, to, to)
}

// hlFillsCovering is every fill from `from` in a read that reached at least
// `need`, made again up to `to` when the one held does not reach that far.
//
// The order reads need fills up to the order list they are matched against
// rather than up to the clock: asked up to the clock, no read already made
// could ever answer, and each market in a pass read every fill again.
func (t *Trader) hlFillsCovering(ctx context.Context, from, need, to int64) ([]hyperliquid.Fill, error) {
	h := &t.hlHist
	h.mu.Lock()
	defer h.mu.Unlock()
	fresh := !h.fillsAt.IsZero() && time.Since(h.fillsAt) < hlHistoryFor
	if fresh && from >= h.fillsFrom && need <= h.fillsTo {
		return h.fills, nil
	}
	// A read made again keeps reaching as far back as the one it replaces, so
	// the next market's earlier start is not a reason to read once more.
	if fresh && h.fillsFrom < from {
		from = h.fillsFrom
	}

	var all []hyperliquid.Fill
	seen := map[int64]bool{}
	start := from
	for page := 0; page < 10 && start <= to; page++ {
		var rows []hyperliquid.Fill
		if err := t.hlInfo(ctx, 20, map[string]any{
			"type": "userFillsByTime", "startTime": start, "endTime": to, "aggregateByTime": false,
		}, &rows); err != nil {
			return nil, fmt.Errorf("%s: fill history: %w", t.venue, err)
		}
		hyperliquid.Budget.Spend(float64(len(rows) / 20))
		last := start
		for _, r := range rows {
			if !seen[r.Tid] {
				seen[r.Tid] = true
				all = append(all, r)
			}
			if r.Time > last {
				last = r.Time
			}
		}
		if len(rows) < hlFillsPage {
			break
		}
		// From the last fill's millisecond again rather than past it: two
		// fills can share one, and the second would be skipped. The tid
		// check above absorbs the repeat.
		start = last
	}
	sort.Slice(all, func(i, j int) bool { return all[i].Time < all[j].Time })
	h.fills, h.fillsFrom, h.fillsTo, h.fillsAt = all, from, to, time.Now()
	return all, nil
}

// hlOrders is the two thousand most recent orders, read once a pass, and the
// moment the list was asked for.
//
// need is the end of the range being asked about. A list read before it
// cannot speak for it: answered from one, a round trip placed between the two
// was missing from the archive, which recorded the market complete to need and
// never asked again. A pass asks every market up to the same moment, so the
// list is still read once a pass.
func (t *Trader) hlOrders(ctx context.Context, need int64) ([]hlHistoricalOrder, int64, error) {
	h := &t.hlHist
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.ordersAt.IsZero() && time.Since(h.ordersAt) < hlHistoryFor && h.ordersAt.UnixMilli() >= need {
		return h.orders, h.ordersAt.UnixMilli(), nil
	}
	asked := time.Now()
	var rows []hlHistoricalOrder
	if err := t.hlInfo(ctx, 20, map[string]any{"type": "historicalOrders"}, &rows); err != nil {
		return nil, 0, fmt.Errorf("%s: order history: %w", t.venue, err)
	}
	hyperliquid.Budget.Spend(float64(len(rows) / 20))
	h.orders, h.ordersAt = rows, asked
	return rows, asked.UnixMilli(), nil
}

func (t *Trader) hlIncomeSymbols(ctx context.Context, from, to int64) ([]domain.Symbol, error) {
	fills, err := t.hlFills(ctx, from, to)
	if err != nil {
		return nil, err
	}
	set := map[domain.Symbol]bool{}
	for _, f := range fills {
		set[hyperliquid.SymbolOf(f.Coin)] = true
	}
	// Funding is paid on positions that were held without trading, so a
	// market can owe its place in the history to funding alone.
	var funding []struct {
		Delta struct {
			Coin string `json:"coin"`
		} `json:"delta"`
	}
	if err := t.hlInfo(ctx, 20, map[string]any{
		"type": "userFunding", "startTime": from, "endTime": to,
	}, &funding); err != nil {
		return nil, fmt.Errorf("%s: funding history: %w", t.venue, err)
	}
	for _, f := range funding {
		if f.Delta.Coin != "" {
			set[hyperliquid.SymbolOf(f.Delta.Coin)] = true
		}
	}
	out := make([]domain.Symbol, 0, len(set))
	for s := range set {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

func (t *Trader) hlTradeHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error) {
	fills, err := t.hlFills(ctx, from, to)
	if err != nil {
		return nil, err
	}
	out := []domain.TradeRecord{}
	for _, f := range fills {
		if f.Time < from || f.Time > to || hyperliquid.SymbolOf(f.Coin) != sym {
			continue
		}
		tr, err := hlTradeRecord(f)
		if err != nil {
			return nil, err
		}
		out = append(out, tr)
	}
	return out, nil
}

func hlTradeRecord(f hyperliquid.Fill) (domain.TradeRecord, error) {
	id := strconv.FormatInt(f.Tid, 10)
	px, err := rat("price", f.Px)
	if err != nil {
		return domain.TradeRecord{}, fmt.Errorf("fill %s: %w", id, err)
	}
	sz, err := rat("size", f.Sz)
	if err != nil {
		return domain.TradeRecord{}, fmt.Errorf("fill %s: %w", id, err)
	}
	fee, err := ratSum(f.Fee, f.BuilderFee)
	if err != nil {
		return domain.TradeRecord{}, fmt.Errorf("fill %s: %w", id, err)
	}
	side := domain.Buy
	if f.Side == "A" {
		side = domain.Sell
	}
	return domain.TradeRecord{
		ID: id, OrderID: strconv.FormatInt(f.Oid, 10),
		Symbol: hyperliquid.SymbolOf(f.Coin), Side: side,
		Price: f.Px, Qty: f.Sz,
		QuoteQty:        decimalString(new(big.Rat).Mul(px, sz)),
		Commission:      decimalString(fee),
		CommissionAsset: strings.ToUpper(f.FeeToken),
		RealizedPnL:     f.ClosedPnl,
		// Crossed is the taker's flag: the fill took liquidity.
		Maker: !f.Crossed,
		AtMS:  f.Time,
		// Hyperliquid's own words for what the fill did to the position,
		// flips included, kept as they came.
		Dir: f.Dir,
		// And the position before it, which is what the position history is
		// read from.
		StartPosition: f.StartPosition,
	}, nil
}

func (t *Trader) hlOrderHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.OrderRecord, error) {
	orders, asOf, err := t.hlOrders(ctx, to)
	if err != nil {
		return nil, err
	}
	// Every fill the order list could already count, which is every fill up
	// to the moment it was asked for.
	fills, err := t.hlFillsCovering(ctx, from, asOf, time.Now().UnixMilli())
	if err != nil {
		return nil, err
	}
	byOrder := fillsByOrder(fills)
	out := []domain.OrderRecord{}
	for _, o := range orders {
		if hyperliquid.SymbolOf(o.Order.Coin) != sym || o.Order.Timestamp < from || o.Order.Timestamp > to {
			continue
		}
		r, err := hlOrderRecord(o, byOrder[o.Order.Oid])
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedMS < out[j].CreatedMS })
	return out, nil
}

// hlOrderRecordByID asks about one order again. Hyperliquid has one book, so
// the kind is not needed to find it.
func (t *Trader) hlOrderRecordByID(ctx context.Context, sym domain.Symbol, id string) (domain.OrderRecord, bool, error) {
	oid, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return domain.OrderRecord{}, false, fmt.Errorf("%s: order id %q is not a number", t.venue, id)
	}
	var resp struct {
		Status string            `json:"status"`
		Order  hlHistoricalOrder `json:"order"`
	}
	if err := t.hlInfo(ctx, 2, map[string]any{"type": "orderStatus", "oid": oid}, &resp); err != nil {
		return domain.OrderRecord{}, false, err
	}
	if resp.Status == "unknownOid" {
		return domain.OrderRecord{}, false, nil
	}
	fills, err := t.hlFills(ctx, resp.Order.Order.Timestamp, time.Now().UnixMilli())
	if err != nil {
		return domain.OrderRecord{}, false, err
	}
	r, err := hlOrderRecord(resp.Order, fillsByOrder(fills)[oid])
	if err != nil {
		return domain.OrderRecord{}, false, err
	}
	if r.Symbol != sym {
		return domain.OrderRecord{}, false, fmt.Errorf("%s: order %s is on %s, not %s", t.venue, id, r.Symbol, sym)
	}
	return r, true, nil
}

func fillsByOrder(fills []hyperliquid.Fill) map[int64][]hyperliquid.Fill {
	out := map[int64][]hyperliquid.Fill{}
	for _, f := range fills {
		out[f.Oid] = append(out[f.Oid], f)
	}
	return out
}

// hlOrderRecord is one order in the venue's own words, with the average price
// and the quote amount worked out from its fills.
func hlOrderRecord(h hlHistoricalOrder, fills []hyperliquid.Fill) (domain.OrderRecord, error) {
	o := h.Order
	id := strconv.FormatInt(o.Oid, 10)
	side := domain.Buy
	if o.Side == "A" {
		side = domain.Sell
	}
	orig, err := rat("size", o.OrigSz)
	if err != nil {
		return domain.OrderRecord{}, fmt.Errorf("order %s: %w", id, err)
	}
	left, err := rat("remaining size", o.Sz)
	if err != nil {
		return domain.OrderRecord{}, fmt.Errorf("order %s: %w", id, err)
	}
	r := domain.OrderRecord{
		Kind: domain.OrderKindPlain, ID: id,
		ClientID: strings.TrimPrefix(strings.ToLower(o.Cloid), "0x"),
		Symbol:   hyperliquid.SymbolOf(o.Coin), Side: side,
		Type:          o.OrderType,
		Price:         o.LimitPx,
		OrigQty:       o.OrigSz,
		ExecutedQty:   decimalString(new(big.Rat).Sub(orig, left)),
		Status:        h.Status,
		TimeInForce:   o.Tif,
		ReduceOnly:    o.ReduceOnly,
		ClosePosition: o.IsPositionTpsl,
		CreatedMS:     o.Timestamp,
		UpdatedMS:     h.StatusTimestamp,
	}
	if o.IsTrigger {
		r.TriggerPrice = o.TriggerPx
		// Hyperliquid's triggers watch the mark and nothing else.
		r.WorkingType = "MARK_PRICE"
	}
	if len(fills) > 0 {
		qty, quote := new(big.Rat), new(big.Rat)
		for _, f := range fills {
			px, err := rat("price", f.Px)
			if err != nil {
				return domain.OrderRecord{}, fmt.Errorf("order %s: %w", id, err)
			}
			sz, err := rat("size", f.Sz)
			if err != nil {
				return domain.OrderRecord{}, fmt.Errorf("order %s: %w", id, err)
			}
			qty.Add(qty, sz)
			quote.Add(quote, new(big.Rat).Mul(px, sz))
		}
		r.CumQuote = decimalString(quote)
		if qty.Sign() > 0 {
			r.AvgPrice = decimalStringN(new(big.Rat).Quo(quote, qty), 8)
		}
	}
	return r, nil
}

// rat reads one of the venue's decimal strings exactly.
func rat(field, s string) (*big.Rat, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return new(big.Rat), nil
	}
	r, ok := new(big.Rat).SetString(s)
	if !ok || strings.ContainsAny(s, "eE/") {
		return nil, fmt.Errorf("%s %q is not a decimal", field, s)
	}
	return r, nil
}

func ratSum(vals ...string) (*big.Rat, error) {
	sum := new(big.Rat)
	for _, v := range vals {
		r, err := rat("fee", v)
		if err != nil {
			return nil, err
		}
		sum.Add(sum, r)
	}
	return sum, nil
}

// decimalString writes an exact decimal: a sum or a product of the venue's
// decimals always terminates, so it is written to as many places as it needs
// and no more.
func decimalString(r *big.Rat) string { return decimalStringN(r, 18) }

func decimalStringN(r *big.Rat, places int) string {
	s := r.FloatString(places)
	if strings.Contains(s, ".") {
		s = strings.TrimRight(strings.TrimRight(s, "0"), ".")
	}
	if s == "-0" {
		s = "0"
	}
	return s
}

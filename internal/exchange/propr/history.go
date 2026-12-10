package propr

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The history tabs' reading of a Propr account: its trades and its orders, as
// Propr lists them. The archive the tabs read (see internal/account) is
// brought up to date from these, the same as from Hyperliquid's.
//
// Every figure is Propr's own string. A trade says what the position was
// before it (positionSizeBefore), so the position history is built from
// Propr's fills exactly as it is from Hyperliquid's, and its sums match
// Propr's closed positions: entry, fees and closed PnL were checked against
// /positions?status=closed on 2026-12-02 to the last digit.
//
// One account per challenge attempt. A new attempt is a new account, and this
// reads the active one; what the archive already holds of an earlier attempt
// stays in it.

// historyPages bounds one listing: 50 pages of 100 rows. A challenge account
// with more trades than that is read back as far as this goes.
const historyPages = 50

func (t *Trader) HistorySupported() bool { return true }

// HistoryLimits: Propr states no retention. The defaults stand: the archive
// reads back three months and treats an unfilled order older than three days
// as possibly gone.
func (t *Trader) HistoryLimits() (time.Duration, time.Duration) { return 0, 0 }

// trades lists the account's trades executed in [from, to], newest first, the
// order Propr lists them in. Paging stops at the first page that reaches
// older than from.
func (t *Trader) trades(ctx context.Context, from, to int64) ([]wireTrade, error) {
	acct, err := t.accountID(ctx)
	if err != nil {
		return nil, err
	}
	var out []wireTrade
	for i := 0; i < historyPages; i++ {
		var resp page[wireTrade]
		cctx, cancel := t.call(ctx)
		err := t.api.do(cctx, "GET", fmt.Sprintf("/accounts/%s/trades?limit=%d&offset=%d", acct, pageRows, i*pageRows), nil, &resp)
		cancel()
		if err != nil {
			return nil, err
		}
		older := false
		for _, tr := range resp.Data {
			at := ms(tr.ExecutedAt)
			if at < from {
				older = true
				continue
			}
			if at <= to {
				out = append(out, tr)
			}
		}
		if older || len(resp.Data) < pageRows {
			break
		}
	}
	return out, nil
}

// IncomeSymbols is every market with a trade in [from, to]. Propr has no
// funding or income list of its own, so the trades are the whole answer.
func (t *Trader) IncomeSymbols(ctx context.Context, from, to int64) ([]domain.Symbol, error) {
	trs, err := t.trades(ctx, from, to)
	if err != nil {
		return nil, err
	}
	seen := map[domain.Symbol]bool{}
	var out []domain.Symbol
	for _, tr := range trs {
		s := symbolOf(tr.Asset)
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out, nil
}

// TradeHistory is one market's trades in [from, to].
func (t *Trader) TradeHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error) {
	trs, err := t.trades(ctx, from, to)
	if err != nil {
		return nil, err
	}
	var out []domain.TradeRecord
	for _, tr := range trs {
		if symbolOf(tr.Asset) == sym {
			out = append(out, tr.record())
		}
	}
	return out, nil
}

// record is a trade as the history archive keeps one.
func (tr wireTrade) record() domain.TradeRecord {
	side := sideOf(tr.Side)
	asset := tr.FeeAsset
	if asset == "" {
		asset = settle
	}
	return domain.TradeRecord{
		ID:              tr.TradeID,
		OrderID:         tr.OrderID,
		Symbol:          symbolOf(tr.Asset),
		Side:            side,
		PositionSide:    strings.ToUpper(tr.PositionSide),
		Price:           tr.Price,
		Qty:             tr.Quantity,
		QuoteQty:        tr.QuoteQuantity,
		Commission:      tr.Fee,
		CommissionAsset: asset,
		RealizedPnL:     tr.RealizedPnl,
		Maker:           tr.LiquidityType == "maker",
		AtMS:            ms(tr.ExecutedAt),
		Dir:             domain.TradeDirection(side, tr.PositionSide, tr.RealizedPnl, tr.Type == "close"),
		StartPosition:   signedBefore(tr.PositionSide, tr.PositionSizeBefore),
	}
}

// signedBefore is the position before a trade as the archive signs it: long
// above zero, short below. Empty where Propr did not say, which keeps the
// trade out of the position history rather than placing it wrong.
func signedBefore(positionSide, size string) string {
	size = strings.TrimSpace(size)
	if size == "" {
		return ""
	}
	if _, err := strconv.ParseFloat(size, 64); err != nil {
		return ""
	}
	if strings.EqualFold(positionSide, "short") && strings.Trim(size, "0.") != "" {
		return "-" + strings.TrimPrefix(size, "-")
	}
	return size
}

// orders lists the account's orders made in [from, to], newest first.
func (t *Trader) orders(ctx context.Context, from, to int64) ([]wireOrder, error) {
	acct, err := t.accountID(ctx)
	if err != nil {
		return nil, err
	}
	var out []wireOrder
	for i := 0; i < historyPages; i++ {
		var resp page[wireOrder]
		cctx, cancel := t.call(ctx)
		err := t.api.do(cctx, "GET", fmt.Sprintf("/accounts/%s/orders?limit=%d&offset=%d", acct, pageRows, i*pageRows), nil, &resp)
		cancel()
		if err != nil {
			return nil, err
		}
		older := false
		for _, o := range resp.Data {
			at := ms(o.CreatedAt)
			if at < from {
				older = true
				continue
			}
			if at <= to {
				out = append(out, o)
			}
		}
		if older || len(resp.Data) < pageRows {
			break
		}
	}
	return out, nil
}

// OrderHistory is one market's orders made in [from, to].
func (t *Trader) OrderHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.OrderRecord, error) {
	os, err := t.orders(ctx, from, to)
	if err != nil {
		return nil, err
	}
	var out []domain.OrderRecord
	for _, o := range os {
		if symbolOf(o.Asset) == sym {
			out = append(out, o.record())
		}
	}
	return out, nil
}

// OrderRecordByID asks Propr for one order again.
func (t *Trader) OrderRecordByID(ctx context.Context, _ domain.OrderKind, _ domain.Symbol, id string) (domain.OrderRecord, bool, error) {
	acct, err := t.accountID(ctx)
	if err != nil {
		return domain.OrderRecord{}, false, err
	}
	o, err := t.byID(ctx, acct, id)
	if err != nil {
		// byID says "no order" in its own words; anything the client could not
		// read is an error the pass reports.
		if strings.Contains(err.Error(), "no order") {
			return domain.OrderRecord{}, false, nil
		}
		return domain.OrderRecord{}, false, err
	}
	return o.record(), true, nil
}

// record is an order as the history archive keeps one. The status is put in
// the archive's own words where the order is done, so it is read as final.
func (o wireOrder) record() domain.OrderRecord {
	r := domain.OrderRecord{
		Kind:          domain.OrderKindPlain,
		ID:            o.OrderID,
		ClientID:      coidOf(o.IntentID),
		Symbol:        symbolOf(o.Asset),
		Side:          sideOf(o.Side),
		Type:          orderType(o.Type),
		Price:         strp(o.Price),
		AvgPrice:      strp(o.AverageFillPrice),
		TriggerPrice:  strp(o.TriggerPrice),
		OrigQty:       o.Quantity,
		ExecutedQty:   o.CumulativeQuantity,
		CumQuote:      o.CumulativeQuote,
		Status:        orderStatus(o.Status),
		TimeInForce:   o.TimeInForce,
		ReduceOnly:    o.ReduceOnly,
		ClosePosition: o.ClosePosition,
		CreatedMS:     ms(o.CreatedAt),
		UpdatedMS:     ms(o.UpdatedAt),
	}
	if r.UpdatedMS == 0 {
		r.UpdatedMS = r.CreatedMS
	}
	return r
}

// orderType is Propr's type word as the history tab shows Hyperliquid's.
func orderType(s string) string {
	switch s {
	case "market":
		return "Market"
	case "limit":
		return "Limit"
	case "stop_market":
		return "Stop Market"
	case "stop_limit":
		return "Stop Limit"
	case "take_profit_market":
		return "Take Profit Market"
	case "take_profit_limit":
		return "Take Profit Limit"
	}
	return s
}

// orderStatus is Propr's status word in the archive's: the four final ones in
// capitals, which OrderRecord.Final reads, and anything still working as open.
func orderStatus(s string) string {
	switch s {
	case "filled":
		return "FILLED"
	case "cancelled", "canceled":
		return "CANCELED"
	case "rejected":
		return "REJECTED"
	case "expired":
		return "EXPIRED"
	}
	return "open"
}

func strp(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

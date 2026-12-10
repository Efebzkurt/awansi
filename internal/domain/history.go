package domain

import "strings"

// The account's history as the venue keeps it, for the two history tabs.
//
// Separate from Order and Fill on purpose. Those are the terminal's working
// view of an account, in float64 and in this project's own vocabulary, and they
// are right for deciding what to do next. These are records: what the exchange
// wrote down, field for field, and shown to somebody as the truth about their
// money. So every figure stays the decimal string the venue sent, and every
// status stays the venue's own word, and nothing between the venue and the
// screen does arithmetic on either.

// TradeRecord is one execution, exactly as the venue reported it.
type TradeRecord struct {
	// Venue is the exchange the row is from, on a list that covers more than
	// one. Empty where the request named the venue.
	Venue        Venue  `json:"venue,omitempty"`
	ID           string `json:"id"`
	OrderID      string `json:"order_id"`
	Symbol       Symbol `json:"symbol"`
	Side         Side   `json:"side"`
	PositionSide string `json:"position_side,omitempty"`
	// Decimal strings, never parsed into a float on the way through.
	Price           string `json:"price"`
	Qty             string `json:"qty"`
	QuoteQty        string `json:"quote_qty"`
	Commission      string `json:"commission"`
	CommissionAsset string `json:"commission_asset"`
	RealizedPnL     string `json:"realized_pnl"`
	Maker           bool   `json:"maker"`
	AtMS            int64  `json:"at_ms"`
	// Dir is what the trade did to the position: Open Long, Close Short and so
	// on. The venue's own words where it states them, Hyperliquid on every
	// fill, and worked out where it does not. See TradeDirection.
	Dir string `json:"dir,omitempty"`
	// StartPosition is the signed size of the position before this trade, where
	// the venue states it: Hyperliquid on every fill. Empty where it does not.
	// What the position history is built from, and not shown on the trade
	// history itself. See PositionRecord.
	StartPosition string `json:"-"`
}

// FundingPayment is one funding payment on one market: positive was paid to
// the account, negative was charged to it, as the venue writes it.
type FundingPayment struct {
	Symbol Symbol
	AtMS   int64
	Amount string
}

// PositionRecord is one position from the fill that opened it from flat to the
// fill that took it back to flat.
//
// One position per market at a time, the way a perpetuals account holds them:
// buying more of what is already held adds to the same position, and selling
// part of it leaves the same position open. Only a position back at zero is a
// record; one still open is on the positions tab instead. A fill that goes
// through zero to the other side ends one position and starts the next.
//
// Every figure is a sum or a size-weighted average of the venue's own numbers
// on the fills, as exact decimal strings. Nothing about the position is
// estimated: the venue says on every fill what the position was before it.
type PositionRecord struct {
	// Venue is the exchange the row is from, on a list that covers more than
	// one. Empty where the request named the venue.
	Venue Venue `json:"venue,omitempty"`
	// ID is the closing fill's, which no other position on the venue shares.
	ID     string `json:"id"`
	Symbol Symbol `json:"symbol"`
	// Side is "long" or "short".
	Side     string `json:"side"`
	OpenedMS int64  `json:"opened_ms"`
	ClosedMS int64  `json:"closed_ms"`
	// EntryPrice is the average of the fills that opened and added to it,
	// weighted by size; ClosePrice the same of the fills that took it off.
	EntryPrice string `json:"entry_price"`
	ClosePrice string `json:"close_price"`
	// ClosedQty is everything taken off, which is everything put on.
	ClosedQty string `json:"closed_qty"`
	// MaxQty is the largest the position was at any point.
	MaxQty string `json:"max_qty"`
	// ClosingPnL is the sum of the venue's closed PnL on the reducing fills.
	// Fees are every fill's, opening ones included, and Funding what the
	// position was paid (positive) or paid out (negative) while it was open.
	ClosingPnL string `json:"closing_pnl"`
	Fees       string `json:"fees"`
	Funding    string `json:"funding"`
	// RealizedPnL is what the position made in the end: ClosingPnL less Fees,
	// plus Funding.
	RealizedPnL string `json:"realized_pnl"`
	// Fills is how many fills it took, from the first to the last.
	Fills int `json:"fills"`
}

// OrderKind separates the venue's two books of orders.
//
// A venue can keep conditional orders in a book of their own, with ids of
// their own, apart from ordinary orders. The kind is what keeps their ids from
// colliding. Hyperliquid keeps one book, so every record is the plain kind.
type OrderKind string

const (
	OrderKindPlain OrderKind = "order"
	OrderKindAlgo  OrderKind = "algo"
)

// OrderRecord is one order, exactly as the venue reported it.
type OrderRecord struct {
	// Venue is the exchange the row is from, on a list that covers more than
	// one. Empty where the request named the venue.
	Venue        Venue     `json:"venue,omitempty"`
	Kind         OrderKind `json:"kind"`
	ID           string    `json:"id"`
	ClientID     string    `json:"client_id,omitempty"`
	Symbol       Symbol    `json:"symbol"`
	Side         Side      `json:"side"`
	PositionSide string    `json:"position_side,omitempty"`
	// The venue's own words: LIMIT, MARKET, STOP_MARKET and so on. OrigType is
	// what the order was placed as, where the venue reports both.
	Type     string `json:"type"`
	OrigType string `json:"orig_type,omitempty"`

	Price        string `json:"price"`
	AvgPrice     string `json:"avg_price"`
	TriggerPrice string `json:"trigger_price"`
	// MARK_PRICE or CONTRACT_PRICE, which is the last price.
	WorkingType string `json:"working_type,omitempty"`
	OrigQty     string `json:"orig_qty"`
	ExecutedQty string `json:"executed_qty"`
	CumQuote    string `json:"cum_quote"`

	// The venue's status word, for example FILLED, CANCELED, EXPIRED.
	Status        string `json:"status"`
	TimeInForce   string `json:"time_in_force,omitempty"`
	ReduceOnly    bool   `json:"reduce_only"`
	ClosePosition bool   `json:"close_position"`

	CreatedMS int64 `json:"created_ms"`
	UpdatedMS int64 `json:"updated_ms"`

	// On an algo order that triggered, the ordinary order it placed.
	ActualOrderID string `json:"actual_order_id,omitempty"`
}

// Final reports whether the venue will never change this order again.
//
// Anything not listed is treated as still changing, which is the safe direction: an order believed final that was not
// would sit in the archive with a status the exchange has since replaced, while
// one believed open that was final only costs another look.
func (o OrderRecord) Final() bool {
	switch o.Status {
	// The words the archive itself writes for an order the ledger closed.
	case "FILLED", "CANCELED", "REJECTED", "EXPIRED":
		return true
	// Hyperliquid's words, lower case. A trigger order there that has fired
	// is done: what it placed is an order of its own with a record of its
	// own. Every way it has of cancelling
	// or refusing ends in Canceled or Rejected, marginCanceled,
	// reduceOnlyCanceled and the rest.
	case "filled", "canceled", "rejected", "triggered":
		return true
	}
	return strings.HasSuffix(o.Status, "Canceled") || strings.HasSuffix(o.Status, "Rejected")
}

package domain

// Side is which way an order goes, in the venues' language rather than the
// UI's. The chart says long and short; every exchange says buy and sell, and
// translating once at the boundary is cheaper than carrying both everywhere.
type Side string

const (
	Buy  Side = "buy"
	Sell Side = "sell"
)

func (s Side) Opposite() Side {
	if s == Buy {
		return Sell
	}
	return Buy
}

type OrderType string

const (
	Market OrderType = "market"
	Limit  OrderType = "limit"
	// Stop is an entry that does not rest on the book. The venue watches a
	// trigger price and sends a market order when the market trades through it,
	// which is the breakout trade: a buy above the market and a sell below it,
	// the opposite side to where a limit of the same direction would sit.
	//
	// Market on trigger, never limit. A stop-limit is two prices and a way to
	// miss the move it was placed for, and the entry this terminal offers is
	// the one that gets in.
	Stop OrderType = "stop"
)

// OrderStatus is the lifecycle of an order.
//
// Two of these are not venue states. StatusSubmitting is written before the
// venue is called, and StatusUnknown when a call timed out with no answer,
// both are this system recording what it does not know, which is what lets the
// reconciler settle them later instead of guessing. An order whose fate is
// unknown must never be silently retried: that is how one intended position
// becomes two.
type OrderStatus string

const (
	StatusSubmitting OrderStatus = "submitting"
	StatusOpen       OrderStatus = "open"
	StatusPartial    OrderStatus = "partial"
	StatusFilled     OrderStatus = "filled"
	StatusCanceled   OrderStatus = "canceled"
	StatusRejected   OrderStatus = "rejected"
	StatusExpired    OrderStatus = "expired"
	StatusUnknown    OrderStatus = "unknown"
)

// Done reports whether an order has reached a state it will not leave.
func (s OrderStatus) Done() bool {
	switch s {
	case StatusFilled, StatusCanceled, StatusRejected, StatusExpired:
		return true
	}
	return false
}

// OrderPurpose separates an entry from the protection attached to it.
type OrderPurpose string

const (
	PurposeEntry OrderPurpose = "entry"
	PurposeTP    OrderPurpose = "tp"
	PurposeSL    OrderPurpose = "sl"
	PurposeClose OrderPurpose = "close"
)

// PlaceOrder is a request to the venue, after validation.
//
// Qty is always in base units. Contracts are converted inside the adapter and
// the conversion never leaks upward, see Instrument.ContractSize.
type PlaceOrder struct {
	Symbol Symbol
	Side   Side
	Type   OrderType
	Qty    float64
	Price  float64
	// TriggerPrice is what the venue watches on a Stop. It has to be on the
	// far side of the market from a limit of the same direction, above for a
	// buy, below for a sell, and the server checks that against the live mark
	// before this is built, because a venue's own refusal arrives as a code.
	TriggerPrice  float64
	ReduceOnly    bool
	ClientOrderID string
	TakeProfit    float64
	StopLoss      float64
	Leverage      int

	// AddsToPosition says there is already a position open in this symbol, so
	// this entry will merge into it rather than open one.
	//
	// It exists to save a round trip on the common path. Protection that has to
	// be placed after the entry has to replace what is resting rather than add
	// to it, and finding out what is resting costs a request made while the
	// position is unprotected. On the first entry in a market there is nothing
	// to replace, and the server already holds the snapshot that says so.
	//
	// False is the safe direction to be wrong in only because the server sets
	// it from the same snapshot it refuses stale accounts on. Anything placing
	// an order without one should leave it true.
	AddsToPosition bool
}

// Order is one order as the venue reports it.
type Order struct {
	VenueOrderID  string       `json:"venue_order_id,omitempty"`
	ClientOrderID string       `json:"coid,omitempty"`
	Venue         Venue        `json:"venue"`
	Symbol        Symbol       `json:"symbol"`
	Purpose       OrderPurpose `json:"purpose,omitempty"`
	Side          Side         `json:"side"`
	Type          OrderType    `json:"type"`
	Price         float64      `json:"price,omitempty"`
	TriggerPrice  float64      `json:"trigger_price,omitempty"`
	Qty           float64      `json:"qty"`
	FilledQty     float64      `json:"filled_qty"`
	AvgPrice      float64      `json:"avg_price,omitempty"`
	ReduceOnly    bool         `json:"reduce_only,omitempty"`
	// ClosePosition marks an order that closes whatever is open when it
	// triggers rather than a fixed size, a position TP/SL on Hyperliquid. The
	// venue sends such an order with no quantity, so Qty is zero and means "all of it".
	ClosePosition bool        `json:"close_position,omitempty"`
	Status        OrderStatus `json:"status"`
	RejectReason  string      `json:"reject_reason,omitempty"`
	AtMS          int64       `json:"at_ms"`
}

// Fill is one execution against one of our orders.
type Fill struct {
	VenueTradeID string  `json:"venue_trade_id"`
	VenueOrderID string  `json:"venue_order_id,omitempty"`
	Venue        Venue   `json:"venue"`
	Symbol       Symbol  `json:"symbol"`
	Side         Side    `json:"side"`
	Price        float64 `json:"price"`
	Qty          float64 `json:"qty"`
	Fee          float64 `json:"fee"`
	FeeAsset     string  `json:"fee_asset,omitempty"`
	RealizedPnL  float64 `json:"realized_pnl,omitempty"`
	AtMS         int64   `json:"at_ms"`
}

package domain

// The requests a venue's trader takes besides placing an order: changing the
// protection on a position or on a resting entry, amending a resting order, and
// reading how a market is set up. They are here rather than in any one venue's
// trader so that internal/exchange.Trader, and everything that calls it, names
// no venue package.

// Protection is a take-profit and a stop-loss for a position that already
// exists.
//
// Separate from PlaceOrder because it is a different act. A bracket on an entry
// is part of opening the trade; this is changing where the exits sit on a trade
// that is already on, which is what dragging a level on the chart means, and
// it has to reach the exchange or the line is a drawing.
type Protection struct {
	Symbol Symbol
	// Side is the position's side, not the exit's. A long is protected by sell
	// orders, and getting this backwards doubles the position rather than
	// closing it, so the caller states what is open and this derives the rest.
	Side Side
	Qty  float64

	// Zero means "no level of this kind", and that is a request to remove one
	// that exists rather than an omission to ignore. A stop the user dragged
	// off the chart has to leave the exchange too.
	TakeProfit float64
	StopLoss   float64
}

// BracketAmend is a change to the protection on an entry that has not filled.
//
// The third thing a level can be, after "placed with the order" and "placed on
// a position". It exists because a resting order is a decision already made:
// the size, the price and the risk were all settled when it went in, and the
// one part of it a person keeps thinking about between then and the fill is
// where the exits sit.
type BracketAmend struct {
	Symbol Symbol
	// VenueOrderID is the entry being amended. Ours is no use here, this is
	// the exchange being asked to change one of its own records.
	VenueOrderID string

	// Side and Qty are the entry's, not an exit's. The exits are separate
	// orders sized and sided from them, and getting them backwards places a
	// second entry.
	Side Side
	Qty  float64

	// Zero removes a level, the same as in Protection.
	TakeProfit float64
	StopLoss   float64
}

// OrderAmend is a change to the entry itself: where it rests, or how big it is.
//
// Distinct from BracketAmend, which changes the exits hanging off it. The two
// are separate calls because they are separate decisions and separate orders:
// the bracket is two further orders on the book, where this is the one order
// the person actually placed.
type OrderAmend struct {
	Symbol       Symbol
	VenueOrderID string
	Side         Side
	// Type is what the order already is. An amendment does not change it: a
	// limit stays a limit and a stop stays a stop, and a venue asked to change
	// the kind of an order is a venue asked to place a different one.
	Type OrderType

	// Price is where a limit rests, TriggerPrice where a stop waits, and Qty
	// how much of either. Zero means "leave this as it is", so an amendment
	// that only moves a price does not have to know the size.
	Price        float64
	TriggerPrice float64
	Qty          float64

	// What the order is besides its levels, for the venue whose amendment
	// replaces the whole order rather than the parts named. Hyperliquid's
	// modify is that: an order sent without its client id, its reduce-only
	// flag or its remaining size is sent without them. Filled is how much of
	// Qty has already traded.
	ClientOrderID string
	ReduceOnly    bool
	Filled        float64
}

// MarketSetting is how one market is set up on this account: margined cross or
// isolated, at what leverage. Either can be missing from a reading.
type MarketSetting struct {
	MarginMode string
	Leverage   int
}

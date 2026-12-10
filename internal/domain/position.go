package domain

// Position is an open position as the venue reports it.
type Position struct {
	Venue    Venue   `json:"venue"`
	Symbol   Symbol  `json:"symbol"`
	Side     Side    `json:"side"`
	Qty      float64 `json:"qty"`
	Entry    float64 `json:"entry"`
	Mark     float64 `json:"mark,omitempty"`
	Leverage int     `json:"leverage,omitempty"`
	// UnrealizedPnL is in quote currency, as the venue computes it. Taken
	// rather than derived: funding, fees and the venue's own mark price all
	// move it, and recomputing from entry and mark disagrees with the number
	// the user sees in the exchange's own app.
	UnrealizedPnL float64 `json:"upnl"`
	LiquidationPx float64 `json:"liq,omitempty"`
	MarginUsed    float64 `json:"margin,omitempty"`
	// MarginRatio is maintenance margin over collateral, as a fraction: 0.18
	// is eighteen percent of the way to liquidation. Both venues compute it the
	// same way and it is the figure their own apps lead with, because it is the
	// one risk number that is comparable across positions, a liquidation
	// price has to be read against a mark to mean anything, and five of them
	// have to be read against five.
	MarginRatio float64 `json:"margin_ratio,omitempty"`
	// MarginMode is MarginCross or MarginIsolated, and it decides what the two
	// figures above are about: an isolated position risks the margin it was
	// given, a cross one risks the account.
	MarginMode string `json:"margin_mode,omitempty"`
	// IsolatedWallet is the margin an isolated position holds, as the venue
	// keeps it: what was posted, plus anything added, less anything removed.
	// Not MarginUsed, which is notional over leverage and ignores both.
	//
	// Carried for the liquidation estimate on an order that adds to the
	// position, which merges this into the new margin. Zero on cross.
	IsolatedWallet float64 `json:"iso_wallet,omitempty"`
	// TakeProfit and StopLoss are the levels the venue holds against the
	// position itself. Protection placed as orders of its own arrives as orders
	// and is reconciled in the browser. Zero means the venue is holding nothing, not that nothing is
	// protecting this position.
	TakeProfit float64 `json:"tp,omitempty"`
	StopLoss   float64 `json:"sl,omitempty"`
	AtMS       int64   `json:"at_ms"`
	// EnteredMS is when the position was opened from flat or flipped to its
	// side, told from the venue's trades; zero when they do not reach back that
	// far. The chart draws its entry path from that candle.
	EnteredMS int64 `json:"entered_ms,omitempty"`
}

// The two ways a position can be margined.
//
// Cross risks the whole account behind every position and is what every venue
// here defaults to. Isolated walls one market off with the margin it was given,
// so the worst case is losing that and not the account, at the cost of being
// liquidated by a move a cross position would have survived.
//
// Lower case because that is what the venues report on a position, and the
// terminal reads more of these than it writes.
const (
	MarginCross    = "cross"
	MarginIsolated = "isolated"
)

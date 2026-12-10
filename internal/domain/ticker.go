package domain

// Ticker is a symbol's rolling 24-hour summary.
type Ticker struct {
	Symbol Symbol  `json:"symbol"`
	Last   float64 `json:"last"`
	// Change and ChangePct are the move over the trailing 24 hours, in quote
	// currency and in percent, as the venue computes them. Both, because
	// neither answers the other's question: a percentage compares two coins,
	// the absolute says what the move is worth on a position.
	Change    float64 `json:"change"`
	ChangePct float64 `json:"change_pct"`
	// QuoteVolume is 24h turnover in the symbol's own quote currency, the only
	// volume figure that compares across symbols at all, 700,000 DOGE and 2.7
	// BTC are not the same size. Comparable within a quote asset, and close
	// enough between USDT and USDC to rank them together.
	QuoteVolume float64 `json:"quote_volume"`
}

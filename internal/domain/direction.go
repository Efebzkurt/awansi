package domain

import "strings"

// What a trade did to the position, in the words Hyperliquid's own history
// uses. Hyperliquid states it on every fill, flips included ("Long > Short"),
// and that is shown as it came. These are the words worked out for a venue
// that does not say.
const (
	DirOpenLong   = "Open Long"
	DirCloseLong  = "Close Long"
	DirOpenShort  = "Open Short"
	DirCloseShort = "Close Short"
)

// TradeDirection works out what a trade did to the position.
//
// In hedge mode the position side says which position the trade was on, so a
// buy on the long opens it and a sell closes it. In one-way mode the trade
// closed something when it realised a profit or a loss, or when its order
// could only reduce a position; otherwise it opened one. The one trade this
// can misread is a close at exactly the entry price on an order that was not
// reduce-only, and a trade that closed one side and opened the other reads as
// the close.
func TradeDirection(side Side, positionSide, realizedPnL string, reduces bool) string {
	switch strings.ToUpper(positionSide) {
	case "LONG":
		if side == Buy {
			return DirOpenLong
		}
		return DirCloseLong
	case "SHORT":
		if side == Sell {
			return DirOpenShort
		}
		return DirCloseShort
	}
	if reduces || nonZero(realizedPnL) {
		if side == Sell {
			return DirCloseLong
		}
		return DirCloseShort
	}
	if side == Sell {
		return DirOpenShort
	}
	return DirOpenLong
}

// nonZero reports whether a decimal string holds anything but zero.
func nonZero(s string) bool {
	for _, r := range s {
		if r >= '1' && r <= '9' {
			return true
		}
	}
	return false
}

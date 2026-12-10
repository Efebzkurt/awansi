package hyperliquid

import (
	"math/big"
	"strconv"
	"strings"
)

// The venue's rules for the numbers in an order, as strings on the wire.
//
// A perpetual's price has at most five significant figures, or as many as its
// whole part needs when that is longer, and at most six decimals less the
// market's size decimals. A size has the market's size decimals. Anything
// finer is refused rather than rounded, so it is rounded here, the way the
// venue's own app does: to the nearest, a half rounding away from zero.
//
// The arithmetic is decimal, on the shortest string that reads back as the
// float, so 0.125 rounds to 0.13 as written rather than to whatever its binary
// neighbour rounds to. Trailing zeros are dropped: "95000", "0.0147", "0".

// perpMaxDecimals is the decimal allowance a perpetual's price shares with its
// size decimals.
const perpMaxDecimals = 6

// PriceWire is a price rounded to what the venue accepts for a market with
// szDecimals size decimals, as the wire carries it.
func PriceWire(px float64, szDecimals int) string {
	return priceWire(strconv.FormatFloat(px, 'f', -1, 64), szDecimals)
}

// MarketSlippage is how far past its reference a market order may fill.
//
// Hyperliquid has no market order. What it takes is a limit priced to cross
// the book at once, with what does not fill cancelled, so the limit is the
// reference moved this far against the trader. Five percent is the venue's
// own app's figure: it bounds a fill on a thin book, and an ordinary one
// never meets it.
const MarketSlippage = "0.05"

// SlippedPriceWire is the limit a market order goes out at: ref moved
// MarketSlippage against the trader, up for a buy and down for a sell, then
// rounded as any price is. The arithmetic is decimal, so the five percent of
// 83010 is 4150.5 exactly.
func SlippedPriceWire(ref float64, isBuy bool, szDecimals int) string {
	r, _ := new(big.Rat).SetString(strconv.FormatFloat(ref, 'f', -1, 64))
	slip, _ := new(big.Rat).SetString(MarketSlippage)
	factor := new(big.Rat).SetInt64(1)
	if isBuy {
		factor.Add(factor, slip)
	} else {
		factor.Sub(factor, slip)
	}
	r.Mul(r, factor)
	return priceWire(trimZeros(r.FloatString(18)), szDecimals)
}

func priceWire(s string, szDecimals int) string {
	whole := s
	if i := strings.IndexByte(s, '.'); i >= 0 {
		whole = s[:i]
	}
	sig := len(strings.TrimLeft(whole, "-"))
	if sig < 5 {
		sig = 5
	}
	s = roundSignificant(s, sig)
	places := perpMaxDecimals - szDecimals
	if places < 0 {
		places = 0
	}
	return roundPlaces(s, places)
}

// SizeWire is a size rounded to the market's size decimals.
func SizeWire(sz float64, szDecimals int) string {
	return roundPlaces(strconv.FormatFloat(sz, 'f', -1, 64), szDecimals)
}

// trimZeros drops a decimal string's trailing zeros and a bare point.
func trimZeros(s string) string {
	if strings.Contains(s, ".") {
		s = strings.TrimRight(strings.TrimRight(s, "0"), ".")
	}
	return s
}

// WireFloat reads a wire string back as a number.
func WireFloat(s string) float64 {
	f, _ := strconv.ParseFloat(s, 64)
	return f
}

// roundPlaces rounds a plain decimal string to places decimals, a half away
// from zero, with no trailing zeros.
func roundPlaces(s string, places int) string {
	r, ok := new(big.Rat).SetString(s)
	if !ok {
		return s
	}
	neg := r.Sign() < 0
	r.Abs(r)
	scale := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(places)), nil)
	r.Mul(r, new(big.Rat).SetInt(scale))
	r.Add(r, big.NewRat(1, 2))
	n := new(big.Int).Quo(r.Num(), r.Denom())
	out := new(big.Rat).SetFrac(n, scale).FloatString(places)
	if strings.Contains(out, ".") {
		out = strings.TrimRight(strings.TrimRight(out, "0"), ".")
	}
	if neg && out != "0" {
		out = "-" + out
	}
	return out
}

// roundSignificant rounds a plain decimal string to sig significant figures,
// a half away from zero. Figures before the point beyond sig are not touched:
// the callers ask for at least as many as the whole part has.
func roundSignificant(s string, sig int) string {
	digits := strings.TrimLeft(s, "-")
	whole, frac := digits, ""
	if i := strings.IndexByte(digits, '.'); i >= 0 {
		whole, frac = digits[:i], digits[i+1:]
	}
	whole = strings.TrimLeft(whole, "0")
	var places int
	if whole != "" {
		places = sig - len(whole)
	} else {
		lead := len(frac) - len(strings.TrimLeft(frac, "0"))
		if lead == len(frac) {
			return "0"
		}
		places = sig + lead
	}
	if places < 0 {
		places = 0
	}
	return roundPlaces(s, places)
}

package domain

import (
	"math"
)

// Instrument is what the terminal needs to know about a tradable symbol.
//
// Lives here rather than in a venue package because order validation, the size
// control and three adapters all read it. The numbers are the venue's own
// trading rules, and they are the difference between an order the exchange
// accepts and one it rejects for reasons the user cannot see.
type Instrument struct {
	Symbol Symbol `json:"symbol"`
	Base   string `json:"base"`
	Quote  string `json:"quote"`

	TickSize    float64 `json:"tick_size"`
	StepSize    float64 `json:"step_size"`
	MinQty      float64 `json:"min_qty"`
	MinNotional float64 `json:"min_notional"`

	// ContractSize is how much of the base asset one contract represents, one on
	// Hyperliquid. Sizes cross this boundary in base units
	// and are converted at the adapter; a factor applied the wrong way round
	// here is an order ten thousand times the size intended.
	ContractSize float64 `json:"contract_size"`

	// MaxLeverage is 0 when the venue will not say without a signed request.
	MaxLeverage int `json:"max_leverage"`

	// OnlyIsolated is true where the venue refuses cross margin on this market.
	// Hyperliquid lists a few like that, and a margin picker offering cross on
	// one is a control whose every press is refused.
	OnlyIsolated bool `json:"only_isolated,omitempty"`
	// StrictIsolated is an isolated market whose margin may be added to but
	// never taken back out until the position closes.
	StrictIsolated bool `json:"strict_isolated,omitempty"`

	// Dex is the venue's sub-exchange the market lists on, empty for the main
	// list. On Hyperliquid a builder exchange (xyz) keeps its own markets and
	// its own margin account beside the main one.
	Dex string `json:"dex,omitempty"`
	// Class is what the market tracks: crypto, stock, index, commodity, fx,
	// preipo, or other. The venue does not say; this project files each one.
	Class string `json:"class,omitempty"`
	// Name is what people call the thing, where a source that knows says so.
	// Hyperliquid lists tickers only. Its xyz markets are named from trade.xyz's
	// own descriptions (hyperliquid.xyzNames); the main list's coins carry
	// none, and are named from the market cap ranking where shown.
	Name string `json:"name,omitempty"`

	PriceDp int `json:"price_dp"`
	QtyDp   int `json:"qty_dp"`

	// PricePrecision is the venue's own price precision, zero where it has no
	// such figure. Not PriceDp, which follows the tick. The liquidation
	// estimate cuts the price it assumes a market order fills at to this many
	// places.
	PricePrecision int `json:"price_precision,omitempty"`
}

// LeverageTier is one rung of a venue's leverage ladder: a position of up to
// MaxNotional, in quote currency, may use at most MaxLeverage.
//
// The venue's margin tiers. The multiplier falls as the position grows, so
// the ladder also answers the question a leverage dialog asks the other way
// round: at this multiplier, how big can the position be.
type LeverageTier struct {
	MaxNotional float64 `json:"max_notional"`
	MaxLeverage int     `json:"max_leverage"`
	// MaintMarginRate and MaintAmount are what a position on this rung has to
	// keep: notional times the rate, less the amount. The amount is what stops the requirement jumping at each rung's floor,
	// because a position one dollar over it is not suddenly riskier than one a
	// dollar under.
	//
	// Carried so the browser can say where an order not yet placed would be
	// liquidated. Once the position exists the venue says so itself, and that
	// figure is the one drawn. Zero where the venue did not report them.
	MaintMarginRate float64 `json:"mmr,omitempty"`
	MaintAmount     float64 `json:"cum,omitempty"`
}

// PositionCap is the largest position a ladder allows at lev, in quote
// currency, or 0 when the ladder says nothing.
//
// The biggest rung that still permits lev. A rung's MaxNotional is the whole
// position up to it, not an increment on the rung below, so the answer is one
// rung's figure rather than a sum.
func PositionCap(ladder []LeverageTier, lev int) float64 {
	most := 0.0
	for _, t := range ladder {
		if t.MaxLeverage >= lev && t.MaxNotional > most {
			most = t.MaxNotional
		}
	}
	return most
}

// DeriveMaintAmounts fills in each rung's maintenance amount from the rates, for
// a venue that publishes the rates alone. The ladder must be sorted smallest
// position first.
//
// The amount is whatever makes the requirement continuous at each floor: at the
// notional where one rung ends and the next begins, both rungs have to ask the
// same maintenance margin. A ladder that already carries it is left alone by the
// caller.
func DeriveMaintAmounts(ladder []LeverageTier) {
	cum := 0.0
	for i := range ladder {
		if i > 0 {
			floor := ladder[i-1].MaxNotional
			cum += floor * (ladder[i].MaintMarginRate - ladder[i-1].MaintMarginRate)
		}
		ladder[i].MaintAmount = cum
	}
}

// CeilingOf is the highest multiplier a ladder offers at any size, or 0.
func CeilingOf(ladder []LeverageTier) int {
	best := 0
	for _, t := range ladder {
		if t.MaxLeverage > best {
			best = t.MaxLeverage
		}
	}
	return best
}

// DecimalsFor is how many places a tick or a step needs to be written exactly.
//
// The two fields above are this applied to TickSize and StepSize, which is why
// it lives beside them, rather than in each adapter that fills in the same two
// fields.
//
// The loop scales the tick by successive powers of ten until it lands on a
// whole number: 0.001 is three places, 0.5 is one, 1 is none. Ten is the
// ceiling and eight the answer past it, which is more places than any venue
// quotes and is what a tick that will not resolve gets rather than a panic.
// Zero or negative means the venue did not say, and two is the ordinary guess.
func DecimalsFor(tick float64) int {
	if tick <= 0 {
		return 2
	}
	for d := 0; d <= 10; d++ {
		scaled := tick * math.Pow(10, float64(d))
		if math.Abs(scaled-math.Round(scaled)) < 1e-9 {
			return d
		}
	}
	return 8
}

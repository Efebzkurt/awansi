// Package orderkit is order logic that is the same on every venue: pure
// functions over domain orders that each venue's trader uses rather than
// writing its own.
//
// Nothing here talks to an exchange. What belongs here is a rule that would
// otherwise be copied into the next venue's package and drift.
package orderkit

import (
	"math"

	"github.com/efebzkurt/awansi/internal/domain"
)

// LegPlan decides one protective level: which of the resting orders of its kind to
// withdraw, and whether a new one has to be placed.
//
// `want` is the price asked for, rounded to the market's tick, and zero for no
// level. One order already resting at that price is kept, nothing withdrawn and
// nothing placed. Anything else is replaced: a level that moved, one that is
// no longer wanted, and more than one of a kind, which is a duplicate to be
// cleared rather than a level to keep.
func LegPlan(held []domain.Order, purpose domain.OrderPurpose, want float64) ([]domain.Order, bool) {
	var mine []domain.Order
	for _, o := range held {
		if o.Purpose == purpose {
			mine = append(mine, o)
		}
	}
	if want <= 0 {
		return mine, false
	}
	if len(mine) == 1 && SamePrice(mine[0].TriggerPrice, want) {
		return nil, false
	}
	return mine, true
}

// SamePrice compares two prices that went through float parsing on different
// paths, the venue's answer and the tick rounding.
func SamePrice(a, b float64) bool {
	return math.Abs(a-b) <= 1e-9*math.Max(math.Abs(a), math.Abs(b))
}

package domain

import (
	"math"
	"testing"
)

// A ladder: the multiplier falls as the position grows.
func ladder() []LeverageTier {
	return []LeverageTier{
		{MaxNotional: 50_000, MaxLeverage: 125},
		{MaxNotional: 250_000, MaxLeverage: 100},
		{MaxNotional: 1_000_000, MaxLeverage: 50},
		{MaxNotional: 5_000_000, MaxLeverage: 20},
	}
}

func TestPositionCapIsTheBiggestRungThatAllowsTheMultiplier(t *testing.T) {
	for _, c := range []struct {
		lev  int
		want float64
	}{
		{125, 50_000},
		{110, 50_000},
		{100, 250_000},
		{51, 250_000},
		{50, 1_000_000},
		{20, 5_000_000},
		{1, 5_000_000},
		// Over the ceiling nothing allows it, which reads as no figure rather
		// than a cap of zero.
		{150, 0},
	} {
		if got := PositionCap(ladder(), c.lev); got != c.want {
			t.Errorf("PositionCap(%dx) = %v, want %v", c.lev, got, c.want)
		}
	}
	if got := PositionCap(nil, 10); got != 0 {
		t.Errorf("an empty ladder capped at %v", got)
	}
}

// BTCUSDT's ladder as Hyperliquid publishes it on its Leverage & Margin page, with
// the maintenance amounts the page lists beside each rung. Deriving them from
// the rates alone has to land on the same figures, or a venue that publishes
// only rates gets liquidation estimates Hyperliquid would not agree with.
func TestDeriveMaintAmountsMatchesAPublishedLadder(t *testing.T) {
	ladder := []LeverageTier{
		{MaxNotional: 300_000, MaxLeverage: 150, MaintMarginRate: 0.004},
		{MaxNotional: 800_000, MaxLeverage: 100, MaintMarginRate: 0.005},
		{MaxNotional: 3_000_000, MaxLeverage: 75, MaintMarginRate: 0.0065},
		{MaxNotional: 12_000_000, MaxLeverage: 50, MaintMarginRate: 0.01},
		{MaxNotional: 70_000_000, MaxLeverage: 25, MaintMarginRate: 0.02},
		{MaxNotional: 100_000_000, MaxLeverage: 20, MaintMarginRate: 0.025},
		{MaxNotional: 230_000_000, MaxLeverage: 10, MaintMarginRate: 0.05},
	}
	DeriveMaintAmounts(ladder)
	want := []float64{0, 300, 1_500, 12_000, 132_000, 482_000, 2_982_000}
	for i, w := range want {
		if got := ladder[i].MaintAmount; math.Abs(got-w) > 1e-6 {
			t.Errorf("rung %d: maintenance amount %v, want %v", i+1, got, w)
		}
	}
}

func TestCeilingOfIsTheHighestMultiplier(t *testing.T) {
	if got := CeilingOf(ladder()); got != 125 {
		t.Errorf("CeilingOf = %d, want 125", got)
	}
	if got := CeilingOf(nil); got != 0 {
		t.Errorf("an empty ladder has a ceiling of %d", got)
	}
}

package domain

import "testing"

// Moved here with the function it tests, which was four identical copies across
// the adapter packages and is now one. The cases are the ones the trader kept,
// plus the two edges nobody had written down.
func TestDecimalsFor(t *testing.T) {
	for tick, want := range map[float64]int{
		0.1:      1,
		0.01:     2,
		1:        0,
		0.000001: 6,

		// The venue did not say. Two is the ordinary guess, and it is what
		// every adapter fell back to before this was shared.
		0:  2,
		-1: 2,

		// Ticks that are not powers of ten. 0.5 needs one place, 0.25 needs
		// two, and 2.5 needs one, the loop asks how many places write the
		// number exactly, not how small it is.
		0.5:  1,
		0.25: 2,
		2.5:  1,
		5:    0,

		// The smallest tick any venue actually quotes. Hyperliquid prices PEPE in
		// 1e-8 and this has to answer 8, not the ceiling.
		0.00000001: 8,
	} {
		if got := DecimalsFor(tick); got != want {
			t.Errorf("DecimalsFor(%v) = %d, want %d", tick, got, want)
		}
	}
}

// Float arithmetic is why the loop has a tolerance rather than an equality:
// 0.07 * 100 is 7.000000000000001 on this hardware.
func TestDecimalsForSurvivesFloatRepresentation(t *testing.T) {
	for tick, want := range map[float64]int{
		0.07:  2,
		0.003: 3,
		0.029: 3,
	} {
		if got := DecimalsFor(tick); got != want {
			t.Errorf("DecimalsFor(%v) = %d, want %d", tick, got, want)
		}
	}
}

// A tick below the loop's own tolerance answers zero places rather than many.
//
// Pinned as it is rather than fixed, because it is unreachable: the comparison
// is |scaled - round(scaled)| < 1e-9, and at d = 0 a tick smaller than 1e-9 is
// already within that of zero, so the loop stops on the first try and reports a
// whole-number price. The smallest tick any of the three venues quotes is 1e-8,
// which resolves correctly, and 1e-9 itself is not less than the tolerance and
// resolves too.
//
// It is written down because the failure would be silent and total, a market
// priced in billionths drawn and sized to whole units, and because the fix is
// one condition, if a venue ever quotes one.
func TestATickBelowTheToleranceAnswersZeroRatherThanMany(t *testing.T) {
	if got := DecimalsFor(1e-9); got != 9 {
		t.Errorf("DecimalsFor(1e-9) = %d, want 9, equal to the tolerance still resolves", got)
	}
	if got := DecimalsFor(5e-10); got != 0 {
		t.Errorf("DecimalsFor(5e-10) = %d, want 0, this is the quirk, not an improvement", got)
	}
}

package domain

import "testing"

func TestRangeIntervalsParse(t *testing.T) {
	cases := []struct {
		in    Interval
		kind  Kind
		ticks int
		valid bool
	}{
		{"100r", Ranged, 100, true},
		{"22r", Ranged, 22, true},
		{"1r", Ranged, 1, true},
		{"100000r", Ranged, 100_000, true},
		{"1m", Timed, 0, true},
		{"1d", Timed, 0, true},

		// Past the ceiling the user has typed a price, not a tick count.
		{"100001r", Ranged, 0, false},
		// No zero, no leading zeros, no sign, no decimals.
		{"0r", Timed, 0, false},
		{"007r", Timed, 0, false},
		{"-5r", Timed, 0, false},
		{"1.5r", Timed, 0, false},
		{"r", Timed, 0, false},
		{"100R", Timed, 0, false},
		{"", Timed, 0, false},
	}
	for _, c := range cases {
		if got := c.in.Kind(); got != c.kind {
			t.Errorf("%q: Kind = %v, want %v", c.in, got, c.kind)
		}
		if got := c.in.RangeTicks(); got != c.ticks {
			t.Errorf("%q: RangeTicks = %d, want %d", c.in, got, c.ticks)
		}
		if got := c.in.Valid(); got != c.valid {
			t.Errorf("%q: Valid = %v, want %v", c.in, got, c.valid)
		}
	}
}

// A range interval has no step, and that zero is load-bearing: the frontend
// reads it as "this series carries a time per bar" rather than as a bug.
func TestARangeIntervalHasNoStepOrBoundary(t *testing.T) {
	iv := Interval("100r")
	if got := iv.StepMS(); got != 0 {
		t.Errorf("StepMS = %d, want 0", got)
	}
	if got := iv.Boundary(1_788_000_000_000); got != 0 {
		t.Errorf("Boundary = %d, want 0", got)
	}
}

func TestParseIntervalAcceptsRange(t *testing.T) {
	iv, err := ParseInterval("250r")
	if err != nil {
		t.Fatal(err)
	}
	if iv.RangeTicks() != 250 {
		t.Errorf("RangeTicks = %d, want 250", iv.RangeTicks())
	}
	if _, err := ParseInterval("0r"); err == nil {
		t.Error("ParseInterval accepted 0r")
	}
}

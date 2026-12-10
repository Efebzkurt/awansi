package domain

import (
	"testing"
	"time"
)

func ms(s string) int64 {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t.UnixMilli()
}

func TestBoundaryIntradayFloorsToTheGrid(t *testing.T) {
	at := ms("2026-08-21T14:37:42Z")
	cases := []struct {
		iv   Interval
		want string
	}{
		{I1m, "2026-08-21T14:37:00Z"},
		{I5m, "2026-08-21T14:35:00Z"},
		{I15m, "2026-08-21T14:30:00Z"},
		{I1h, "2026-08-21T14:00:00Z"},
		{I4h, "2026-08-21T12:00:00Z"},
		{I1d, "2026-08-21T00:00:00Z"},
	}
	for _, c := range cases {
		if got := c.iv.Boundary(at); got != ms(c.want) {
			t.Errorf("%s.Boundary = %s, want %s", c.iv,
				time.UnixMilli(got).UTC().Format(time.RFC3339), c.want)
		}
	}
}

// The reason weekEpochOffsetMS exists. Every one of these days must resolve to
// the Monday that opened its week; naive floor division resolves them to a
// Thursday instead.
func TestWeeklyBoundaryLandsOnMonday(t *testing.T) {
	cases := []struct{ at, want string }{
		{"2026-08-21T14:37:42Z", "2026-08-17T00:00:00Z"}, // a Friday
		{"2026-08-17T00:00:00Z", "2026-08-17T00:00:00Z"}, // the Monday itself
		{"2026-08-17T00:00:00Z", "2026-08-17T00:00:00Z"},
		{"2026-08-16T23:59:59Z", "2026-08-10T00:00:00Z"}, // Sunday, previous week
		{"2026-08-23T23:59:59Z", "2026-08-17T00:00:00Z"}, // Sunday, same week
		{"1970-01-01T00:00:00Z", "1969-12-29T00:00:00Z"}, // the epoch Thursday
	}
	for _, c := range cases {
		got := I1w.Boundary(ms(c.at))
		gt := time.UnixMilli(got).UTC()
		if got != ms(c.want) {
			t.Errorf("I1w.Boundary(%s) = %s, want %s", c.at, gt.Format(time.RFC3339), c.want)
		}
		if gt.Weekday() != time.Monday {
			t.Errorf("I1w.Boundary(%s) landed on %s, not Monday", c.at, gt.Weekday())
		}
	}
}

// Guards against a regression to plain floor division, which would place every
// weekly open on a Thursday.
func TestWeeklyBoundaryIsNotNaiveFloorDivision(t *testing.T) {
	at := ms("2026-08-21T14:37:42Z")
	naive := (at / I1w.StepMS()) * I1w.StepMS()
	if I1w.Boundary(at) == naive {
		t.Fatal("weekly boundary matches naive floor division; the epoch-Thursday shift is missing")
	}
	if wd := time.UnixMilli(naive).UTC().Weekday(); wd != time.Thursday {
		t.Fatalf("premise wrong: naive division gave %s, expected Thursday", wd)
	}
}

func TestBoundaryIsIdempotent(t *testing.T) {
	at := ms("2026-08-21T14:37:42Z")
	for iv := range stepMS {
		b := iv.Boundary(at)
		if again := iv.Boundary(b); again != b {
			t.Errorf("%s.Boundary not idempotent: %d then %d", iv, b, again)
		}
	}
}

func TestNextIsExactlyOneStepOn(t *testing.T) {
	at := ms("2026-08-21T14:37:42Z")
	for iv := range stepMS {
		if got, want := iv.Next(at), iv.Boundary(at)+iv.StepMS(); got != want {
			t.Errorf("%s.Next = %d, want %d", iv, got, want)
		}
	}
}

func TestBoundaryNeverExceedsItsInput(t *testing.T) {
	for _, s := range []string{
		"1970-01-01T00:00:00Z", "1970-01-02T12:00:00Z",
		"2020-01-01T00:00:00Z", "2026-08-21T14:37:42Z",
	} {
		at := ms(s)
		for iv := range stepMS {
			if b := iv.Boundary(at); b > at {
				t.Errorf("%s.Boundary(%s) = %d is in the future of its input %d", iv, s, b, at)
			}
		}
	}
}

func TestParseIntervalRejectsUnknown(t *testing.T) {
	if _, err := ParseInterval("7m"); err == nil {
		t.Fatal("expected an error for 7m")
	}
	if iv, err := ParseInterval("4h"); err != nil || iv != I4h {
		t.Fatalf("ParseInterval(4h) = %v, %v", iv, err)
	}
}

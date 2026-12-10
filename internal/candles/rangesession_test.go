package candles

import (
	"math"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// A small span on a day the market moved far: what a snapshot sends begins
// hours after midnight, and the session before its first bar has to come with
// it or the browser's VWAP starts there.
func TestSessionBeforeCarriesTheDayAheadOfTheFirstBarSent(t *testing.T) {
	a, err := NewRange(domain.Interval("10r"), 10)
	if err != nil {
		t.Fatal(err)
	}
	day := int64(2 * sessionMS)
	// Yesterday, then today climbing a bar every minute.
	a.Add(100, 1, day-60_000)
	p := 100.0
	for i := 0; i < 40; i++ {
		p += 10
		a.Add(p, 2, day+int64(i)*60_000)
	}

	all := a.History(0)
	// Everything of today's that was folded, bar by bar, as the browser adds it.
	want := SessionSums{Day: day}
	limit := 5
	start := len(all) - limit
	for _, b := range all[:start] {
		if dayOf(b.OpenMS) == day {
			want.add(b)
		}
	}
	got := a.SessionBefore(limit)
	if got == nil {
		t.Fatal("no session sent before the first bar")
	}
	if got.Day != day || got.Bars != want.Bars || math.Abs(got.Turnover-want.Turnover) > 1e-9 ||
		math.Abs(got.Volume-want.Volume) > 1e-9 || math.Abs(got.SumSq-want.SumSq) > 1e-6 {
		t.Errorf("SessionBefore %+v, want %+v", *got, want)
	}
	if got.Bars == 0 || got.Volume == 0 {
		t.Error("today's bars ahead of the first sent are not counted")
	}

	// All of it sent: nothing of today comes before the first bar.
	if s := a.SessionBefore(0); s != nil {
		t.Errorf("a snapshot starting at the first bar folded carries %+v", *s)
	}
}

// Past the cap the oldest bars are dropped, and what they added to the day
// stays counted.
func TestSessionSumsSurviveTheHistoryCap(t *testing.T) {
	a, err := NewRange(domain.Interval("1r"), 1)
	if err != nil {
		t.Fatal(err)
	}
	day := int64(3 * sessionMS)
	var vol float64
	p := 100.0
	for i := 0; i < historyCap+500; i++ {
		p++
		a.Add(p, 1, day+int64(i))
		vol++
	}
	sent := a.History(100)
	lead := a.SessionBefore(100)
	if lead == nil {
		t.Fatal("no session before the first bar")
	}
	var inSent float64
	for _, b := range sent {
		inSent += b.Volume
	}
	if f := a.Forming(); f != nil {
		inSent += f.Volume
	}
	if math.Abs(lead.Volume+inSent-vol) > 1e-6 {
		t.Errorf("lead %v plus sent %v is not the %v folded today", lead.Volume, inSent, vol)
	}
}

func TestDayOfIsTheUTCMidnight(t *testing.T) {
	if got := dayOf(sessionMS + 5); got != sessionMS {
		t.Errorf("dayOf = %d", got)
	}
	if got := dayOf(sessionMS); got != sessionMS {
		t.Errorf("dayOf on the boundary = %d", got)
	}
}

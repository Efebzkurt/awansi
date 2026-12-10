package candles

import (
	"math"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The promise a range chart makes is the one in its name: every bar is the
// span. These tests hold the aggregator to it on the input that broke it.
//
// On 2026-10-04 at 21:11:05.119 UTC, BTCUSDT printed about 300
// market trades in seven milliseconds alternating between roughly 85,911 and
// 86,020 to 86,047 (the exchange's own tape confirms it). The aggregator kept a
// print that jumped past the span as one tall bar, so a $40 chart drew some
// three hundred bars of $100 to $140. A range bar is now closed at its
// boundary and the jump filled with bars of exactly the span.

const btc40 = domain.Interval("400r") // 400 ticks of 0.1, forty dollars

func newBTC40(t *testing.T) *RangeAggregator {
	t.Helper()
	a, err := NewRange(btc40, 40)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

// pingPong is the shape of the burst: the market walking up to 86,019.2,
// then prints alternating between the two sides, the upper one drifting up as
// the real one did.
func pingPong() []float64 {
	px := []float64{85940, 85960, 85980, 86000, 86019.2, 85978, 85938, 85912.7}
	hi := 86019.2
	for i := 0; i < 300; i++ {
		if i%2 == 0 {
			px = append(px, hi)
			hi = math.Min(math.Round((hi+0.1)*10)/10, 86047.3)
		} else {
			px = append(px, math.Round((85912.7-float64(i%7)*0.1)*10)/10)
		}
	}
	return px
}

// onGrid reports whether a price is a whole number of ticks.
func onGrid(p, tick float64) bool {
	n := p / tick
	return math.Abs(n-math.Round(n)) < 1e-6
}

func assertSpan(t *testing.T, bars []Bar, span, tick float64) {
	t.Helper()
	if len(bars) == 0 {
		t.Fatal("no bars closed; the input is not exercising the roll")
	}
	tall := 0
	for i, b := range bars {
		h := b.High - b.Low
		if h > span+tick/2 {
			tall++
			if tall <= 3 {
				t.Errorf("bar %d is %.1f tall on a %.0f span: %v..%v", i, h, span, b.Low, b.High)
			}
		}
		for _, p := range []float64{b.Open, b.High, b.Low, b.Close} {
			if !onGrid(p, tick) {
				t.Errorf("bar %d has %v, which is not on the %v tick grid", i, p, tick)
				break
			}
		}
	}
	if tall > 3 {
		t.Errorf("%d bars taller than the span in all", tall)
	}
}

func TestTheRealBurstDrawsNoBarTallerThanTheSpan(t *testing.T) {
	a := newBTC40(t)
	for i, px := range pingPong() {
		a.Add(px, 0.05, 1791148265119+int64(i/50))
	}
	assertSpan(t, a.DrainRolled(), 40, 0.1)
}

// A closed bar is exactly the span, not merely at most: the boundary is where
// it closes, wherever the print that crossed it landed.
func TestAClosedBarIsExactlyTheSpan(t *testing.T) {
	a := newBTC40(t)
	for i, px := range pingPong() {
		a.Add(px, 0.05, int64(i))
	}
	for i, b := range a.DrainRolled() {
		if h := b.High - b.Low; math.Abs(h-40) > 0.05 {
			t.Fatalf("bar %d is %.2f tall, want exactly 40", i, h)
		}
	}
}

// A jump fills with bars of the span, the next one opening where the last
// closed, so the series stays continuous and the print's volume lands on the
// bar that holds its price, not on the bars that only fill the distance.
func TestAJumpFillsWithBarsOfTheSpan(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.Add(135, 2, 1)

	rolled := a.DrainRolled()
	if len(rolled) != 3 {
		t.Fatalf("rolled %d bars, want 3 of ten: 100..110, 110..120, 120..130", len(rolled))
	}
	for i, b := range rolled {
		if b.Low != 100+10*float64(i) || b.High != 110+10*float64(i) {
			t.Errorf("bar %d = %v..%v, want %v..%v", i, b.Low, b.High, 100+10*float64(i), 110+10*float64(i))
		}
		if i > 0 && b.Open != rolled[i-1].Close {
			t.Errorf("bar %d opened at %v, not where bar %d closed at %v", i, b.Open, i-1, rolled[i-1].Close)
		}
	}
	f := a.Forming()
	if f == nil || f.Open != 130 || f.Close != 135 {
		t.Fatalf("forming bar = %+v, want it open at 130 and holding the print at 135", f)
	}
	if f.Volume != 2 || f.Trades != 1 {
		t.Errorf("forming bar volume %v trades %d, want the print's 2 and 1", f.Volume, f.Trades)
	}
	for i, b := range rolled[1:] {
		if b.Volume != 0 || b.Trades != 0 {
			t.Errorf("filler bar %d carries volume %v, trades %d; nothing traded there", i+1, b.Volume, b.Trades)
		}
	}
}

// A jump far beyond anything a fill should draw, a bad print or a market that
// gapped, does not become thousands of bars: the bar is closed at its
// boundary and the print opens a new one marked as following a gap.
func TestAnImplausibleJumpIsAGapNotThousandsOfBars(t *testing.T) {
	a := newBTC40(t)
	a.Add(86000, 1, 0)
	a.Add(96000, 1, 1)

	rolled := a.DrainRolled()
	if len(rolled) > maxRangeFill+1 {
		t.Fatalf("rolled %d bars for one print", len(rolled))
	}
	assertSpan(t, rolled, 40, 0.1)
	f := a.Forming()
	if f == nil || f.Open != 96000 || !f.Gapped {
		t.Fatalf("forming bar = %+v, want a fresh bar at 96000 marked as a gap", f)
	}
}

// History rebuilt from candles keeps the same promise, and stays on the tick
// grid rather than at the interpolated prices of the walk through a candle.
func TestCandleHistoryIsTheSpanAndOnTheGrid(t *testing.T) {
	a := newBTC40(t)
	var src []Bar
	px := 85000.0
	for i := 0; i < 300; i++ {
		o := px
		c := px + float64((i*37)%90-45)
		hi := math.Max(o, c) + float64(i%13)
		lo := math.Min(o, c) - float64(i%11)
		src = append(src, Bar{OpenMS: int64(i) * 60000, Open: o, High: hi, Low: lo, Close: c, Volume: 10})
		px = c
	}
	if n := a.Backfill(src); n == 0 {
		t.Fatal("backfill closed nothing")
	}
	assertSpan(t, a.History(10000), 40, 0.1)
}

// The burst itself, as the exchange recorded it: 2044 prints from its tape
// across those fifty milliseconds, folded at the forty-dollar span the chart
// was drawn at. The synthetic test above is the shape; this is the event.
func TestTheRecordedBurstDrawsOnlyFortyDollarBars(t *testing.T) {
	raw, err := os.ReadFile("testdata/btcusdt-burst-2026-10-04.csv")
	if err != nil {
		t.Fatal(err)
	}
	a := newBTC40(t)
	prints := 0
	for _, line := range strings.Split(string(raw), "\n") {
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		f := strings.Split(line, ",")
		if len(f) != 3 {
			t.Fatalf("bad line %q", line)
		}
		at, err1 := strconv.ParseInt(f[0], 10, 64)
		px, err2 := strconv.ParseFloat(f[1], 64)
		qty, err3 := strconv.ParseFloat(f[2], 64)
		if err1 != nil || err2 != nil || err3 != nil {
			t.Fatalf("bad line %q", line)
		}
		a.Add(px, qty, at)
		prints++
	}
	if prints < 2000 {
		t.Fatalf("read %d prints, want the 2044 recorded", prints)
	}
	bars := a.DrainRolled()
	assertSpan(t, bars, 40, 0.1)
	for i, b := range bars {
		if math.Abs(b.High-b.Low-40) > 0.05 {
			t.Fatalf("bar %d is %.2f tall, want exactly 40", i, b.High-b.Low)
		}
	}
}

// A boundary is arithmetic, and arithmetic on a tick of 0.1 in floating point
// comes out as 85992.70000000001. The chart was sent exactly that. Every price
// a bar carries is written with no more decimals than the tick has.
func TestBoundariesAreWrittenWithTheTicksDecimals(t *testing.T) {
	a := newBTC40(t)
	for i, px := range pingPong() {
		a.Add(px, 0.05, int64(i))
	}
	for i, b := range a.DrainRolled() {
		for _, p := range []float64{b.Open, b.High, b.Low, b.Close} {
			s := strconv.FormatFloat(p, 'f', -1, 64)
			if dot := strings.IndexByte(s, '.'); dot >= 0 && len(s)-dot-1 > 1 {
				t.Fatalf("bar %d carries %s, more decimals than a 0.1 tick", i, s)
			}
		}
	}
}

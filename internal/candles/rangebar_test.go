package candles

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

const rangeIV = domain.Interval("100r")

func newRangeT(t *testing.T, span float64) *RangeAggregator {
	t.Helper()
	a, err := NewRange(rangeIV, span)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestBarClosesOnlyWhenPriceHasTravelledTheSpan(t *testing.T) {
	a := newRangeT(t, 10)

	// Nine dollars of travel is not ten, however many trades it took.
	for i, px := range []float64{100, 103, 101, 109} {
		a.Add(px, 1, int64(i))
		if got := a.DrainRolled(); len(got) != 0 {
			t.Fatalf("after %v the bar closed early: %+v", px, got)
		}
	}
	if a.Forming() == nil {
		t.Fatal("no bar forming")
	}

	a.Add(110, 1, 5)
	rolled := a.DrainRolled()
	if len(rolled) != 1 {
		t.Fatalf("rolled %d bars, want 1", len(rolled))
	}
	b := rolled[0]
	if b.Open != 100 || b.High != 110 || b.Low != 100 || b.Close != 110 {
		t.Errorf("OHLC = %v/%v/%v/%v, want 100/110/100/110", b.Open, b.High, b.Low, b.Close)
	}
	if b.Trades != 5 {
		t.Errorf("Trades = %d, want 5", b.Trades)
	}
}

// The range is high-to-low, not distance from the open. A bar that drifts down
// and then back up has travelled the span even though it ends where it started.
func TestRangeIsMeasuredHighToLowNotFromTheOpen(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.Add(96, 1, 1)
	if len(a.DrainRolled()) != 0 {
		t.Fatal("closed on four dollars of travel")
	}
	a.Add(106, 1, 2) // high 106, low 96: exactly ten
	rolled := a.DrainRolled()
	if len(rolled) != 1 {
		t.Fatalf("rolled %d bars, want 1", len(rolled))
	}
	if rolled[0].Close != 106 {
		t.Errorf("Close = %v, want 106", rolled[0].Close)
	}
}

// The next bar opens where the last one closed, so the series is continuous.
// The name of this test was right and its assertion was not.
//
// It asked for the open to be the first print after the roll, 112, which is the
// behaviour that put gaps in the chart: the distance between the print that
// closed a bar and the next one to arrive is drawn as empty space, and on a
// fast move that distance is large. Both the type doc and Add say a range bar
// opens where the last one closed, and so did this test's own name.
//
// 110 is that close. The 112 print is not lost: it opens the bar at 110 and is
// folded in, so it is the high and it is the close.
func TestTheNextBarOpensAtThePriceThatClosedTheLast(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.Add(110, 1, 1)
	a.DrainRolled()

	a.Add(112, 1, 2)
	b := a.Forming()
	if b == nil {
		t.Fatal("no bar forming after the roll")
	}
	if b.Open != 110 {
		t.Errorf("Open = %v, want 110, the close of the bar before it: a gap "+
			"between one bar's close and the next one's open is a hole in a "+
			"series that has no holes", b.Open)
	}
	if b.High != 112 || b.Close != 112 {
		t.Errorf("High/Close = %v/%v, want 112/112: the print that arrived "+
			"after the roll still has to be folded in", b.High, b.Close)
	}
	if b.Trades != 1 {
		t.Errorf("Trades = %d, want 1: opening a bar at a carried price is not "+
			"itself a trade", b.Trades)
	}
	if b.Volume != 1 {
		t.Errorf("Volume = %v, want 1, counted once", b.Volume)
	}
}

// A bar that opens after a feed gap starts at the live price, not at a carried
// one.
//
// The socket dropped and the market moved while nobody was reading it, so the
// last close this process saw is not where the next bar begins. Drawing it as
// continuous would be inventing the part that was missed, which is the one
// thing the Gapped flag exists to prevent.
func TestAGappedBarDoesNotCarryTheOldClose(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.Add(110, 1, 1)
	a.DrainRolled()

	a.MarkGap()
	a.Add(300, 1, 2)
	b := a.Forming()
	if b == nil {
		t.Fatal("no bar forming after the gap")
	}
	if b.Open != 300 {
		t.Errorf("Open = %v, want 300, the first price seen after the gap", b.Open)
	}
	if !b.Gapped {
		t.Error("the bar opened after a gap and does not say so")
	}
}

// A quiet market leaves the bar open. This is the whole difference from a timed
// bar, whose RollTo closes it so the chart does not look stalled.
func TestTimePassingDoesNotCloseARangeBar(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.RollTo(999_999_999)
	if got := a.DrainRolled(); len(got) != 0 {
		t.Fatalf("the clock closed a range bar: %+v", got)
	}
	if a.Forming() == nil {
		t.Fatal("the bar should still be open")
	}
}

// A reconnect must not leave one candle holding the prints from either side of
// the hole.
func TestMarkGapCutsTheBarAndFlagsTheNextOne(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.Add(102, 1, 1)

	a.MarkGap()

	cut := a.DrainRolled()
	if len(cut) != 1 {
		t.Fatalf("the open bar was not cut at the gap: %d bars", len(cut))
	}
	if cut[0].High != 102 || cut[0].Close != 102 {
		t.Errorf("the cut bar should hold only what arrived before the gap, got %+v", cut[0])
	}
	if cut[0].Gapped {
		t.Error("the bar before the gap is complete as far as it goes; the flag belongs on the next one")
	}

	a.Add(140, 1, 2)
	next := a.Forming()
	if next == nil {
		t.Fatal("no bar after the gap")
	}
	if !next.Gapped {
		t.Error("the bar after a reconnect must say the tape before it is missing")
	}

	// And the flag is spent, it marks one bar, not every bar thereafter.
	a.Add(160, 1, 3)
	a.DrainRolled()
	a.Add(161, 1, 4)
	if b := a.Forming(); b != nil && b.Gapped {
		t.Error("the gap flag leaked into a later bar")
	}
}

// Seeding is meaningless here and must not quietly install a candle from
// somewhere else.
func TestSeedDoesNothing(t *testing.T) {
	a := newRangeT(t, 10)
	a.Seed(Bar{OpenMS: 1, Open: 500, High: 900, Low: 100, Close: 700})
	if a.Forming() != nil {
		t.Errorf("Seed installed a bar: %+v", a.Forming())
	}
	if got := a.DrainRolled(); len(got) != 0 {
		t.Errorf("Seed rolled a bar: %+v", got)
	}
}

func TestNewRangeRejectsATimedInterval(t *testing.T) {
	if _, err := NewRange(domain.I1m, 10); err == nil {
		t.Fatal("NewRange accepted 1m")
	}
	if _, err := NewRange(rangeIV, 0); err == nil {
		t.Fatal("NewRange accepted a zero span")
	}
}

// The interface is what internal/feed holds, so both kinds must satisfy it.
var _ Folder = (*RangeAggregator)(nil)
var _ Folder = (*Aggregator)(nil)

// A closed range bar has at most one wick, and it is always on the side
// opposite the close.
//
// This falls out of when the bar rolls rather than being arranged. The range is
// checked after every print, so before the completing print `high - low` was
// under the span and after it is not, which means that print must have
// extended the high or the low. The close is that print. So the close sits on
// an extreme, and the wick, if there is one, is the distance from the open to
// the other extreme.
//
// Two wicks would mean the bar closed at a price inside its own range, which
// only happens if a bar is rolled one print late. Some platforms do exactly
// that, which is why their range charts show candles with wicks both ends.
func TestAClosedBarAlwaysClosesOnAnExtreme(t *testing.T) {
	a := newRangeT(t, 10)

	// A walk with reversals, so bars close in both directions.
	prints := []float64{
		100, 104, 101, 108, 106, 111, // up through the range
		113, 109, 115, 104, // back down through it
		106, 103, 99, 112, // and a jump out
		101, 97, 108, 95,
	}
	for i, px := range prints {
		a.Add(px, 1, int64(i))
	}

	closed := a.DrainRolled()
	if len(closed) < 3 {
		t.Fatalf("only %d bars closed; the walk is not exercising the roll", len(closed))
	}
	for i, b := range closed {
		if b.Close != b.High && b.Close != b.Low {
			t.Errorf("bar %d closed at %v, inside its own range %v..%v, a bar rolled one print late",
				i, b.Close, b.Low, b.High)
		}
		// And the wick that does exist is on the far side of the open.
		if b.Close == b.High && b.Open > b.Close {
			t.Errorf("bar %d closed at its high %v but opened above it at %v", i, b.Close, b.Open)
		}
		if b.Close == b.Low && b.Open < b.Close {
			t.Errorf("bar %d closed at its low %v but opened below it at %v", i, b.Close, b.Open)
		}
	}
}

// Bars are numbered so the browser can place them without trusting the order
// they arrive in.
func TestBarsAreNumberedInOrderFromOne(t *testing.T) {
	a := newRangeT(t, 10)
	for i, px := range []float64{100, 110, 112, 122, 124, 134} {
		a.Add(px, 1, int64(i))
	}
	closed := a.DrainRolled()
	if len(closed) != 3 {
		t.Fatalf("closed %d bars, want 3", len(closed))
	}
	for i, b := range closed {
		if want := int64(i + 1); b.Seq != want {
			t.Errorf("bar %d has Seq %d, want %d", i, b.Seq, want)
		}
	}
}

// A gap must not renumber. The sequence is how the browser places bars, so a
// reconnect that reset it would splice the new bars over the old ones.
func TestTheSequenceSurvivesAGap(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)
	a.Add(110, 1, 1)
	a.DrainRolled()

	a.MarkGap()
	a.DrainRolled()

	a.Add(200, 1, 2)
	b := a.Forming()
	if b == nil {
		t.Fatal("no bar after the gap")
	}
	if b.Seq != 2 {
		t.Errorf("Seq = %d after a gap, want 2, numbering continues across it", b.Seq)
	}
}

// srcBar is one timed candle to backfill from.
func srcBar(openMS int64, o, h, l, c, v float64) Bar {
	return Bar{OpenMS: openMS, Open: o, High: h, Low: l, Close: c, Volume: v, Trades: 500}
}

func TestBackfillBuildsHistoryFromTimedCandles(t *testing.T) {
	a := newRangeT(t, 10)

	// Three candles that climb ten dollars each, which is thirty dollars of
	// ground at a ten-dollar span: three bars, and the walk has to find them
	// inside the candles rather than only at their corners.
	n := a.Backfill([]Bar{
		srcBar(0, 100, 110, 100, 110, 40),
		srcBar(60_000, 110, 120, 110, 120, 40),
		srcBar(120_000, 120, 130, 120, 130, 40),
	})
	if n != 3 {
		t.Fatalf("backfill made %d bars from thirty dollars of ground at a 10 span, want 3", n)
	}
	hist := a.History(0)
	if len(hist) != n {
		t.Fatalf("History has %d bars, Backfill reported %d", len(hist), n)
	}

	for i, b := range hist {
		if b.High-b.Low < 10 {
			t.Errorf("bar %d is %v tall, under the span", i, b.High-b.Low)
		}
		if b.TickOnly {
			t.Errorf("bar %d claims to be from the socket", i)
		}
		if b.Trades != 0 {
			t.Errorf("bar %d reports %d prints, but nothing here came from the tape", i, b.Trades)
		}
		if b.Seq != int64(i+1) {
			t.Errorf("bar %d is numbered %d", i, b.Seq)
		}
	}

	// The volume of the ground covered, not a multiple of it.
	var vol float64
	for _, b := range hist {
		vol += b.Volume
	}
	if vol < 119 || vol > 121 {
		t.Errorf("backfilled volume is %v, want the source's 120", vol)
	}

	// Nothing is waiting on the rolled path: the snapshot carries this history,
	// and publishing it again would send every bar twice.
	if got := a.DrainRolled(); len(got) != 0 {
		t.Errorf("backfill queued %d bars for publication", len(got))
	}
}

func TestReconstructedBarsAreContiguous(t *testing.T) {
	a := newRangeT(t, 10)

	// A candle whose corners are far apart at the span being drawn: open at
	// 100, down to 60, up to 140, close at 90. Walked corner to corner, a bar
	// closes somewhere inside a leg and the next one opens at the far end of it,
	// which draws as a wall of empty chart between two neighbouring candles.
	n := a.Backfill([]Bar{
		srcBar(0, 100, 140, 60, 90, 100),
		srcBar(60_000, 90, 150, 80, 140, 100),
	})
	if n < 10 {
		t.Fatalf("made %d bars from 250 dollars of ground at a 10 span, want at least 10", n)
	}

	hist := a.History(0)
	for i := 1; i < len(hist); i++ {
		gap := hist[i].Open - hist[i-1].Close
		if gap > 1e-9 || gap < -1e-9 {
			t.Fatalf("bar %d opens at %v where bar %d closed at %v, a gap of %v",
				i, hist[i].Open, i-1, hist[i-1].Close, gap)
		}
	}

	// Every bar but the last is the span, give or take the step the walk
	// overshoots it by.
	for i, b := range hist[:len(hist)-1] {
		if h := b.High - b.Low; h < 10 || h > 11.3 {
			t.Errorf("bar %d is %v tall, want about the span", i, h)
		}
	}
}

func TestBackfillLeavesTheFirstLivePrintOnAFreshGappedBar(t *testing.T) {
	a := newRangeT(t, 10)
	a.Backfill([]Bar{srcBar(0, 100, 110, 100, 110, 40)})
	before := len(a.History(0))

	a.Add(200, 1, 300_000)
	b := a.Forming()
	if b == nil {
		t.Fatal("no bar forming after the first live print")
	}
	if b.Open != 200 {
		t.Errorf("the live print landed in a reconstructed bar, opening it at %v", b.Open)
	}
	if !b.Gapped {
		t.Error("the bar after the history is not marked as following a gap")
	}
	if !b.TickOnly {
		t.Error("a bar built from prints is not marked as such")
	}
	if got := len(a.History(0)); got != before {
		t.Errorf("history changed from %d to %d bars on the first live print", before, got)
	}
}

func TestBackfillRefusesAnAggregatorThatHasAlreadyFolded(t *testing.T) {
	a := newRangeT(t, 10)
	a.Add(100, 1, 0)

	if n := a.Backfill([]Bar{srcBar(0, 100, 110, 100, 110, 40)}); n != 0 {
		t.Fatalf("backfill made %d bars under a forming bar, want 0", n)
	}
	if b := a.Forming(); b == nil || b.Open != 100 {
		t.Fatalf("the forming bar was disturbed: %+v", b)
	}
}

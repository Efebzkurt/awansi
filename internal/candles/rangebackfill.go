package candles

import (
	"math"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Backfill builds the history a range chart opens on out of timed candles.
//
// Without it a pane that asks for a new span gets one candle and a wait: the
// only range bars in existence are the ones this process folded, and a span
// nobody was watching a minute ago has none. So the klines the venue does
// publish are walked as if they were tape, and the bars that fall out are the
// chart's past.
//
// **The path through each source candle is invented, and that is the whole
// cost of this.** A candle records four prices and no order; a range bar's
// boundaries depend entirely on the order. What is walked here is
// open -> nearer extreme -> further extreme -> close, taking the low first on
// an up candle and the high first on a down one, which is the sequence that
// most often matches the tape and is what every charting package that offers
// range bars over history does. It is a reconstruction, not a recording: the
// bars are the right height and their count over a stretch of market is about
// right, but where exactly each one opened is not knowable from a candle and
// two of these will not agree with the tape print for print.
//
// Each leg of that path is walked in steps rather than jumped in one, and that
// is not a detail. A bar closes on the print that completes its range and the
// next bar opens at the next price to arrive, which, on real tape, is a tick
// away. Fed only four prices a candle, the next price to arrive was the far end
// of a leg, so a bar closed at 77,300 and the one beside it opened at 77,480:
// the chart grew a wall of empty space between two neighbouring candles, which
// on a range chart reads as a gap in the market rather than as an artefact of
// the drawing. Stepping in half-spans keeps the reconstructed series continuous
// the way the real one is, and has the side effect of counting bars by the
// ground the candle covered rather than by how far apart its corners were,
// which is closer to what the tape does, though still under it.
//
// So the reconstruction is labelled rather than passed off. Each bar it makes
// carries TickOnly false, because none of it came from the socket, and its
// trade count is zeroed, four is not the number of prints in that bar, it is
// the number of corners in the candle it was drawn from, and a made-up figure
// is worse than none. Volume is the source candle's own, split across the four
// corners, so a bar's volume is the sum of the volume of the ground it covers;
// its quote turnover is that volume priced along the invented path, so the
// VWAP of a backfilled bar is approximate in the same way its shape is.
//
// After the walk the open bar is closed and the next one is marked as
// following a gap, because it is: the tape between the last kline and the
// first print this feed sees belongs to nobody.
//
// Refuses to run on an aggregator that has already folded anything, history
// goes in front of live bars or not at all, and there is no splicing.
// Returns how many bars it made.
func (a *RangeAggregator) Backfill(src []Bar) int {
	if len(src) == 0 || a.bar != nil || len(a.closed) > 0 {
		return 0
	}
	a.foldCandles(src)
	a.finishBackfill(len(a.closed))
	return len(a.closed)
}

// foldCandles walks the reconstructed path through each candle. See Backfill for
// what that path is and what it costs.
func (a *RangeAggregator) foldCandles(src []Bar) {

	// How far the walk moves between prints: an eighth of a bar, so a bar can
	// overshoot its boundary by at most that much before closing. Finer buys
	// nothing a chart can show and costs a step per tick on a coarse candle;
	// coarser leaves visibly uneven bar heights.
	stride := a.span / 8

	for i, s := range src {
		step := strideAt(src, i)
		if s.Open <= 0 || s.High <= 0 || s.Low <= 0 || s.Close <= 0 {
			continue
		}
		first, second := s.High, s.Low
		if s.Close >= s.Open {
			first, second = s.Low, s.High
		}
		corners := [4]float64{s.Open, first, second, s.Close}

		// The ground this candle covers, which is what the volume is spread
		// over and what the timestamps are spaced along. A candle that opened,
		// closed and never moved covers none, and is one print.
		travel := 0.0
		for i := 1; i < 4; i++ {
			travel += math.Abs(corners[i] - corners[i-1])
		}
		if travel <= 0 {
			a.Add(s.Open, s.Volume, s.OpenMS)
			continue
		}

		// The open, at no size: it is where the first bar of this candle starts,
		// and the volume belongs to the ground covered rather than to the corner.
		a.Add(s.Open, 0, s.OpenMS)

		done := 0.0
		for i := 1; i < 4; i++ {
			from, to := corners[i-1], corners[i]
			leg := to - from
			if leg == 0 {
				continue
			}
			steps := int(math.Ceil(math.Abs(leg) / stride))
			if steps < 1 {
				steps = 1
			}
			if steps > maxLegSteps {
				steps = maxLegSteps
			}
			for k := 1; k <= steps; k++ {
				// On the tick grid: a step between corners is a price the walk made
				// up, and a made up price should at least be one the market could
				// print, or the bars built from it carry it as their high or low.
				price := a.snap(from + leg*float64(k)/float64(steps))
				moved := math.Abs(leg) / float64(steps)
				done += moved
				at := s.OpenMS + int64(step*int64(done*1000/travel)/1000)

				closed := len(a.closed)
				a.Add(price, s.Volume*moved/travel, at)
				// If that step completed a bar, open the next one where this
				// one closed. On real tape the next print is a tick away and
				// the series is continuous for free; here the next price is a
				// step away, and without this the chart shows a wall of empty
				// space between two neighbouring candles, see the doc above.
				if len(a.closed) > closed {
					a.Add(price, 0, at)
				}
			}
		}
	}
}

// finishBackfill closes the history off and hands the next print a clean bar.
//
// zeroTradesBefore is how many of the leading bars were walked out of candles,
// and so have no honest print count.
//
// Whatever the last of the source left open is closed here rather than handed
// to the socket: a bar that is half history and half live tape is the one bar
// on the chart that could not be labelled as either. The bar after it is
// marked as following a gap, because it is, whatever traded between the last
// thing REST returned and the first thing this feed sees belongs to nobody.
func (a *RangeAggregator) finishBackfill(zeroTradesBefore int) {
	// A bar the walk opened at the close of the last one and then never moved
	// is not a bar, it is the seam. It happens whenever the source ran out
	// exactly on a boundary, and rolled it would draw as a flat line one pixel
	// wide at the end of the history.
	if b := a.bar; b != nil && b.Volume == 0 && b.High == b.Low {
		a.bar = nil
	}
	a.roll()
	for i := range a.closed {
		a.closed[i].TickOnly = false
		// Four corners is not a count of prints, and a made-up figure is worse
		// than none.
		if i < zeroTradesBefore {
			a.closed[i].Trades = 0
		}
	}
	// The caller has not subscribed yet and the snapshot carries all of these,
	// so there is nothing waiting for them on the rolled path.
	a.rolled = nil
	a.gapped = true
}

// Continue folds the prints the feed saw live while this history was being
// built, so the chart runs from its history straight into the socket.
//
// Without it, everything that traded between the venue answering and the
// aggregator being installed was dropped, and the first live bar opened at a
// price the chart had never reached: a jump on every range chart after every
// restart of the daemon.
//
// Prints at or before the history's newest are the overlap and are skipped.
// A history walked out of candles holds no prints to prove there was no hole
// between it and the live ones, so the first live bar says it follows a gap.
//
// Returns how many live prints were folded.
func (a *RangeAggregator) Continue(live []domain.Trade) int {
	if len(live) == 0 {
		return 0
	}
	// The bar open, if a Continue before this one left one, is cut where it
	// stands, and the next is marked.
	if a.bar != nil {
		a.roll()
	}
	a.gapped = true

	from := a.lastMS
	n := 0
	for _, t := range live {
		if t.AtMS <= from {
			continue
		}
		a.Add(t.Price, t.Qty, t.AtMS)
		n++
	}
	// Installed after this and sent whole in the pane's snapshot, like the rest
	// of the history, so nothing is waiting for these on the rolled path.
	a.rolled = nil
	return n
}

// LastMS is the time of the newest print this aggregator has folded.
func (a *RangeAggregator) LastMS() int64 { return a.lastMS }

// strideAt is how long candle i of src lasted: to the next one's open, or for
// the last, as long as the one before it.
//
// Used to spread the walk across the candle rather than stamping every step at
// its open. Range bars are placed on the chart by sequence, so this only
// affects the time the axis shows under them, but a chart that says a hundred
// bars happened in the same millisecond is wrong about the one thing it can
// still be right about. Per candle rather than once, because a history can be
// coarse candles bridged to the present by minutes; see feed.bridged. Zero
// from a single candle, which stamps them together.
func strideAt(src []Bar, i int) int64 {
	switch {
	case i+1 < len(src):
		return src[i+1].OpenMS - src[i].OpenMS
	case i > 0:
		return src[i].OpenMS - src[i-1].OpenMS
	}
	return 0
}

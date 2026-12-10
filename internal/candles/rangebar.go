package candles

import (
	"fmt"
	"math"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// RangeAggregator folds trades into bars that close on price travelled rather
// than on the clock.
//
// A range bar opens at a price and stays open until the market has covered
// `span` in either direction, that is, until `high - low` reaches it. The
// point of the shape is that every closed bar is the same height, so the chart
// spends its width on the moves rather than on the hours: a quiet afternoon is
// one bar, and a minute of the market actually doing something is twenty.
//
// Two things follow from that, and both are why this is a separate type rather
// than a flag on Aggregator.
//
// **There is no boundary function.** A timed bar's open can be computed from
// any timestamp inside it, which is what lets the series be indexed as
// `t0 + i*step` and what lets a bar be re-fetched and checked. A range bar's
// open is wherever the previous one closed. Nothing but the sequence of trades
// determines it.
//
// **There is no reseed.** No venue publishes range candles, so there is no REST
// answer to merge in and nothing to correct a drifted bar against. Seed is
// therefore a no-op here, and the whole of the package doc's warning applies
// without the escape hatch: a bar built here came from the socket alone. That
// is what makes internal/feed close the forming bar on a reconnect rather than
// letting one candle span the hole, see MarkGap.
//
// The one thing that is not built from the socket is the history a chart opens
// on, which Backfill walks out of the venue's timed candles because otherwise a
// pane asking for a span nobody was watching gets a single bar. Those are
// marked; see the doc there for what they are and are not.
type RangeAggregator struct {
	iv   domain.Interval
	span float64
	// tick is the market's price step, span over the interval's tick count. A
	// boundary is computed rather than traded at, so it is put back on the grid
	// before it becomes a bar's high, low or close.
	tick float64
	bar  *Bar

	rolled []Bar

	// closed is what this aggregator has already folded, oldest first, so a
	// pane opening onto a feed that is already running gets a chart rather
	// than one candle and a wait.
	//
	// It is kept here because there is nowhere else for it to come from. A
	// timed chart draws its history from the venue's klines; no venue
	// publishes range candles, so the only range history that exists anywhere
	// is the history this process folded. Capped, because a 1r span on a busy
	// market would otherwise grow without limit.
	closed []Bar

	// Set when the feed reconnected while a bar was open. The bar carries it
	// out so the chart can say that this one candle is not to be trusted.
	gapped bool

	// carry is the close of the last bar rolled, which is where the next one
	// opens. Zero before the first roll, where there is nothing to continue
	// from and the first print sets the open itself.
	carry float64

	// seq numbers the bars this aggregator has opened, so the browser can place
	// them without relying on the order they arrive in.
	seq int64

	// before is the session totals of the bars dropped off the front of closed
	// that share closed[0]'s UTC day. See SessionBefore.
	before SessionSums

	// lastMS is the time of the newest print folded, so the feed can hand over
	// only the live prints that came after the history this was built from.
	lastMS int64
}

// maxLegSteps bounds one leg of a reconstructed path.
//
// A leg is walked in half-spans, so a tiny span against a coarse candle would
// otherwise be tens of thousands of steps, a 1-tick span across a daily
// candle is the pathological case. Past this the bars are smaller than anything
// the chart can draw at that scale anyway, and internal/feed sends spans that
// fine to the tape rather than here.
const maxLegSteps = 400

// historyCap is how many closed bars one range aggregator keeps.
//
// Enough to fill a chart several times over at any span somebody would
// actually watch. The memory is a Bar per entry, so this is single-digit
// megabytes per open span and there is one span per pane, not per tab.
const historyCap = 5000

// NewRange builds an aggregator for `iv` with the span already resolved into a
// price.
//
// The span arrives as a price rather than a tick count because a tick is a
// property of one instrument on one venue, and this package knows about
// neither. internal/feed multiplies the interval's RangeTicks by the
// instrument's TickSize once, when it creates this.
func NewRange(iv domain.Interval, span float64) (*RangeAggregator, error) {
	if iv.Kind() != domain.Ranged || iv.RangeTicks() <= 0 {
		return nil, fmt.Errorf("candles: %q is not a range interval", iv)
	}
	if span <= 0 {
		return nil, fmt.Errorf("candles: range span for %q resolved to %v", iv, span)
	}
	return &RangeAggregator{iv: iv, span: span, tick: span / float64(iv.RangeTicks())}, nil
}

// maxRangeFill is how many bars of the span one print may close before the jump
// is treated as a gap instead of filled.
//
// A fill is right for a market that moved a few spans between two prints, which
// is what a fast market does: on 2026-10-04 BTCUSDT printed three hundred
// trades in seven milliseconds alternating a hundred dollars apart, two or
// three forty-dollar bars each way. A print a thousand spans away is a feed
// that dropped or a bad print, and filling it would push the whole chart out of
// the history a pane is sent, for a path nobody traded through.
const maxRangeFill = 64

// snap puts a computed price back on the tick grid.
//
// Twice: onto the grid, then onto the tick's own decimals. Multiplying back by
// a tick of 0.1 leaves float noise in the last digits, 85992.70000000001, which
// is on the grid within a rounding error and is what the chart was then sent.
func (a *RangeAggregator) snap(p float64) float64 {
	if a.tick <= 0 {
		return p
	}
	on := math.Round(p/a.tick) * a.tick
	scale := math.Pow(10, float64(tickDecimals(a.tick)))
	return math.Round(on*scale) / scale
}

// tickDecimals is how many decimal places a tick size is written with: 2 for
// 0.01, 0 for 1, 1 for 0.5.
func tickDecimals(tick float64) int {
	for d := 0; d < 12; d++ {
		scaled := tick * math.Pow(10, float64(d))
		if math.Abs(scaled-math.Round(scaled)) < 1e-9 {
			return d
		}
	}
	return 12
}

func (a *RangeAggregator) Interval() domain.Interval { return a.iv }

// Span is the price a bar has to cover before it closes.
func (a *RangeAggregator) Span() float64 { return a.span }

// Add folds one trade in, closing the bar if this print completed the range.
//
// Zero-priced and negative-quantity trades are ignored, as they are in the
// timed aggregator. Unlike that one there is no lateness test: a range bar has
// no boundary to be late for, and a trade stamped slightly out of order still
// moved the price, so dropping it would lose a real extreme.
func (a *RangeAggregator) Add(price, qty float64, atMS int64) {
	if price <= 0 || qty < 0 {
		return
	}
	if atMS > a.lastMS {
		a.lastMS = atMS
	}

	if a.bar == nil {
		a.open(atMS, price)
	}

	// A print beyond the bar's reach closes it at its boundary, exactly the
	// span from its far side, and the next bar opens there. Repeated until the
	// bar open is one this print fits in, so a jump of three spans is three
	// bars, each the height the chart promises.
	//
	// This used to keep the jump as one tall bar, on the reasoning that
	// splitting it invents a path through prices nothing traded at. It drew a
	// forty-dollar chart full of hundred-dollar bars the moment the market
	// moved fast, which is the moment a range chart is for: see maxRangeFill
	// for the burst that did it. The bars that only cover the distance carry
	// no volume and no trades, which is how a chart that cares can tell them
	// apart; the print's own volume lands on the bar that holds its price.
	half := a.tick / 2
	for filled := 0; ; filled++ {
		b := a.bar
		top := a.snap(b.Low + a.span)
		bottom := a.snap(b.High - a.span)
		edge, beyond := top, price > top+half
		if !beyond && price < bottom-half {
			edge, beyond = bottom, true
		}
		if !beyond {
			break
		}
		if filled == maxRangeFill {
			// Too far to fill: close at the boundary and let the print open a
			// bar of its own, marked, the way a feed gap is.
			a.closeAt(edge)
			a.gapped = true
			a.open(atMS, price)
			break
		}
		a.closeAt(edge)
		a.open(atMS, edge)
	}

	b := a.bar
	if price > b.High {
		b.High = price
	}
	if price < b.Low {
		b.Low = price
	}
	b.Close = price
	b.Volume += qty
	b.QuoteVolume += price * qty
	b.Trades++

	// The bar closes on the print that completed the range, and the next one
	// opens at that same price, which is what makes the series continuous. Within
	// half a tick, because a span of 400 ticks of 0.1 is not exactly 40 in
	// floating point and a print landing on the boundary must still close it.
	if b.High-b.Low >= a.span-half {
		a.roll()
	}
}

// closeAt finishes the open bar at a boundary it reached, the high or the low
// that is exactly the span from its other side, and rolls it.
func (a *RangeAggregator) closeAt(edge float64) {
	b := a.bar
	if edge > b.High {
		b.High = edge
	}
	if edge < b.Low {
		b.Low = edge
	}
	b.Close = edge
	a.roll()
}

// open starts a bar at the price the last one closed at.
//
// That carry is the whole of what makes a range series continuous, and it was
// the thing this file described twice and did not do. Both the type doc and Add
// say a range bar opens where the previous one closed; what actually happened
// was that roll left nothing open and the next print opened a bar at whatever
// price it happened to arrive with. Between the two there is the distance the
// market travelled between one print and the next, drawn as a gap.
//
// Invisible on a quiet market, where consecutive prints are a tick apart, and
// glaring exactly when the chart matters: a fast move is when prints are
// furthest apart, and it is also when a range chart rolls several bars in the
// same second. So the gaps appeared in runs, between bars stamped the same
// minute, which is the shape of it that got noticed.
//
// The print that arrives is not thrown away by this. It opens the bar at the
// carried price and is then folded in by the caller like any other, so it sets
// the high or the low it earned and its volume is counted once.
//
// Not carried across a feed gap. The socket dropped, the market moved while
// nobody was reading it, and the last close this process saw is no longer where
// the next bar begins. That bar opens at the live price and carries Gapped, so
// the chart can say the candle is not to be trusted rather than drawing a
// continuity that was never there.
func (a *RangeAggregator) open(atMS int64, price float64) {
	a.seq++
	at := price
	if a.carry > 0 && !a.gapped {
		at = a.carry
	}
	// Built here rather than through newBar, which counts the trade that made
	// it. This bar is opened by a price, not by a print: the volume and the
	// trade count belong to the fold that follows.
	a.bar = &Bar{
		OpenMS:   atMS,
		Open:     at,
		High:     at,
		Low:      at,
		Close:    at,
		TickOnly: true,
		Seq:      a.seq,
		Gapped:   a.gapped,
	}
	a.gapped = false
}

// roll moves the completed bar out and leaves nothing open, remembering the
// price it closed at so the next one can open there.
func (a *RangeAggregator) roll() {
	if a.bar == nil {
		return
	}
	a.carry = a.bar.Close
	a.rolled = append(a.rolled, *a.bar)
	a.closed = append(a.closed, *a.bar)
	if over := len(a.closed) - historyCap; over > 0 {
		a.dropFront(over)
	}
	a.bar = nil
}

// History is the last `limit` closed bars, oldest first.
//
// A copy, because the caller sends it over a socket while this aggregator keeps
// folding into the slice it came from.
func (a *RangeAggregator) History(limit int) []Bar {
	if limit <= 0 || limit > len(a.closed) {
		limit = len(a.closed)
	}
	out := make([]Bar, limit)
	copy(out, a.closed[len(a.closed)-limit:])
	return out
}

// Covers is how much time the closed bars span, from the first bar's open to
// the last one's. Zero on an empty aggregator.
//
// A range chart's history is a bar count, not a duration, that is the whole
// shape, but the duration is what tells a reader whether they are looking at
// an hour of market or a season of it, and it is what the daemon logs when it
// builds one.
func (a *RangeAggregator) Covers() time.Duration {
	if len(a.closed) < 2 {
		return 0
	}
	first, last := a.closed[0].OpenMS, a.closed[len(a.closed)-1].OpenMS
	if last <= first {
		return 0
	}
	return time.Duration(last-first) * time.Millisecond
}

// MarkGap closes whatever is open and marks the next bar as following a hole in
// the feed.
//
// Called when the socket reconnects. Without it one candle would hold the
// prints from before the drop and the prints from after it, with however much
// the market did in between missing from the middle, and it would be drawn as
// an ordinary bar, because a range chart's x-axis is bar number and a hole in
// it takes up no width. The market may well have completed several whole bars
// inside the gap; those are gone, and no venue can be asked for them.
//
// So the bar is cut where the feed stopped, and the one that follows says it
// begins after a gap. A short bar the user can see beats a normal-looking bar
// that quietly spans two seconds of missing tape.
func (a *RangeAggregator) MarkGap() {
	a.roll()
	a.gapped = true
}

// Seed is a no-op. It exists so a RangeAggregator satisfies the same interface
// as the timed one; there is no venue-published range candle to merge in. What
// history a range chart has comes from Backfill, once, before it starts.
func (a *RangeAggregator) Seed(Bar) {}

// RollTo is a no-op. A timed bar has to be closed by the clock when a market
// goes quiet, or the last one looks current forever. A range bar going quiet is
// the market not having moved far enough yet, which is the correct state and
// the thing the chart is there to show.
func (a *RangeAggregator) RollTo(int64) {}

// Boundary has no meaning for a range bar. Zero, and callers check Kind.
func (a *RangeAggregator) Boundary(int64) int64 { return 0 }

func (a *RangeAggregator) Forming() *Bar { return a.bar }

func (a *RangeAggregator) DrainRolled() []Bar {
	out := a.rolled
	a.rolled = nil
	return out
}

package domain

import (
	"fmt"
	"regexp"
	"strconv"
	"time"
)

// Interval is a candle size. The terminal charts 1m through 1w.
type Interval string

const (
	I1m  Interval = "1m"
	I3m  Interval = "3m"
	I5m  Interval = "5m"
	I15m Interval = "15m"
	I30m Interval = "30m"
	I1h  Interval = "1h"
	I2h  Interval = "2h"
	I4h  Interval = "4h"
	I6h  Interval = "6h"
	I12h Interval = "12h"
	I1d  Interval = "1d"
	I1w  Interval = "1w"
)

// stepMS is the table the Python research code called INTERVAL_MS, ported
// across and extended with the sizes a chart offers that its Parquet store
// never held.
var stepMS = map[Interval]int64{
	I1m: 60_000, I3m: 180_000, I5m: 300_000, I15m: 900_000, I30m: 1_800_000,
	I1h: 3_600_000, I2h: 7_200_000, I4h: 14_400_000, I6h: 21_600_000,
	I12h: 43_200_000, I1d: 86_400_000, I1w: 604_800_000,
}

// weekEpochOffsetMS shifts the weekly grid off the Unix epoch.
//
// This exists because the obvious implementation is wrong in a way that looks
// right. Boundary() is floor division by the step, which is exact for every
// interval that divides a day evenly, and for 1d itself, because the epoch
// began at midnight. It is wrong for 1w, because the epoch began on a
// *Thursday*: floor(t / 604800000) produces weeks running Thursday to
// Wednesday, while every exchange opens its weekly candle on Monday 00:00 UTC.
//
// 1970-01-01 was a Thursday, so the Monday that began that week was
// 1969-12-29, three days earlier. Shifting the grid by those three days before
// dividing and back afterwards anchors it to Monday.
//
// The research code never hit this because its store held nothing coarser than
// 1h. The terminal charts 1w, so it does.
const weekEpochOffsetMS int64 = 3 * 86_400_000

// Kind separates a candle sized by the clock from one sized by price.
//
// Everything in this file used to assume the first. A timed candle has a
// boundary you can compute from a timestamp alone, which is what lets a series
// be addressed as `t0 + i*step` and what lets a bar be re-fetched from the
// venue and compared. A ranged candle has neither: it closes when price has
// travelled far enough, so its length in time is whatever the market made it
// and no exchange publishes one to check ours against.
type Kind uint8

const (
	Timed Kind = iota
	Ranged
)

// rangePattern matches a range interval: a count of the instrument's own tick,
// suffixed `r`. "100r" on BTCUSDT is a bar that closes once price has covered
// 100 ticks of 0.1, so ten dollars.
//
// Ticks rather than a quote-currency price because one number then means the
// same shape on every instrument. A range of "10" would be a sensible ten
// dollars on BTCUSDT and a nonsense on a coin trading at 0.004; a range of 100
// ticks is a hundred of whatever that market actually quotes in, on both.
var rangePattern = regexp.MustCompile(`^([1-9][0-9]*)r$`)

// maxRangeTicks bounds what the textbox will accept.
//
// The ceiling is not a technical limit, the aggregator does not care, but a
// bar of a hundred thousand ticks is $10,000 of BTC, which is a bar every few
// days. Past this the user has almost certainly typed a price rather than a
// tick count, and refusing is friendlier than drawing one candle a week.
const maxRangeTicks = 100_000

func (iv Interval) Kind() Kind {
	if rangePattern.MatchString(string(iv)) {
		return Ranged
	}
	return Timed
}

// RangeTicks is how far price must travel to close the bar, counted in the
// instrument's tick. Zero on a timed interval.
//
// The tick size itself is not known here, it is a property of one instrument
// on one venue, and this type is neither, so turning this into a price is the
// caller's job. internal/feed does it once when it builds the aggregator.
func (iv Interval) RangeTicks() int {
	m := rangePattern.FindStringSubmatch(string(iv))
	if m == nil {
		return 0
	}
	n, err := strconv.Atoi(m[1])
	if err != nil || n <= 0 || n > maxRangeTicks {
		return 0
	}
	return n
}

// Valid covers both kinds. A range interval is valid when it parses and its
// tick count is inside the bounds; there is no table to look it up in, because
// the user types the number.
func (iv Interval) Valid() bool {
	if _, ok := stepMS[iv]; ok {
		return true
	}
	return iv.RangeTicks() > 0
}

// StepMS is the interval's length in milliseconds, and zero on a range
// interval.
//
// Zero is the signal, not a failure: a ranged bar has no fixed length, so
// everything that addresses a series by `t0 + i*step` has to switch to carrying
// a time per bar instead. The frontend reads a zero step exactly that way.
func (iv Interval) StepMS() int64 { return stepMS[iv] }

func (iv Interval) Duration() time.Duration {
	return time.Duration(stepMS[iv]) * time.Millisecond
}

// Boundary is the open time of the candle containing atMS, and zero on a range
// interval, a ranged candle opens when the previous one closed, which is a
// fact about the market rather than something derivable from a clock.
func (iv Interval) Boundary(atMS int64) int64 {
	step, ok := stepMS[iv]
	if !ok || step <= 0 {
		return 0
	}
	if iv == I1w {
		shifted := atMS + weekEpochOffsetMS
		return floorDiv(shifted, step)*step - weekEpochOffsetMS
	}
	return floorDiv(atMS, step) * step
}

// Next is the open time of the candle after the one containing atMS.
func (iv Interval) Next(atMS int64) int64 { return iv.Boundary(atMS) + iv.StepMS() }

// floorDiv rounds toward negative infinity, unlike Go's / which truncates
// toward zero. Pre-1970 timestamps are not a trading concern, but the weekly
// shift makes the dividend negative for the first three days of the epoch and
// a truncating divide there would land the boundary in the future.
func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

func ParseInterval(s string) (Interval, error) {
	iv := Interval(s)
	if !iv.Valid() {
		return "", fmt.Errorf("unknown interval %q", s)
	}
	return iv, nil
}

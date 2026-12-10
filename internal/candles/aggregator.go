// Package candles folds a stream of trades into the candle currently forming.
//
// The forming bar is folded here from the trade stream rather than taken from
// the venue's own candles, so it is built the same way however it arrives.
//
// **A bar built here is for display, not for arithmetic that matters.** Two
// reasons, both unfixable from inside this package:
//
//   - A reconnect loses whatever traded while the socket was down, and those
//     trades are never redelivered. The bar silently under-reports volume with
//     no way to know.
//   - The exchange aggregates its own candles from its own book. Ours agrees
//     closely but is not guaranteed identical.
//
// So: use this to watch price move. Use REST for anything a decision rests on,
// that is what Seed is for, and why the caller is expected to re-seed at
// every boundary rather than trusting an accumulation that has run for hours.
package candles

import (
	"fmt"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Bar is one candle. OpenMS is its boundary, not the time of its first trade.
type Bar struct {
	OpenMS int64   `json:"t"`
	Open   float64 `json:"o"`
	High   float64 `json:"h"`
	Low    float64 `json:"l"`
	Close  float64 `json:"c"`
	Volume float64 `json:"v"`

	// QuoteVolume is the running sum of price x quantity. Carried alongside
	// Volume because their ratio is the bar's VWAP, and a VWAP built from it is
	// the price trade actually happened at rather than a guess from the bar's
	// four corners. It inherits every caveat in the package doc, trades lost
	// to a reconnect are missing from both sums, which is what Seed repairs.
	QuoteVolume float64 `json:"q"`

	Trades int `json:"n"`

	// TakerBuy is the part of Volume whose aggressor was the buyer, so the
	// bar's volume delta is 2 x TakerBuy - Volume. It is the venue's own
	// figure or nothing: the trade stream says which side took. It is never inferred from where the close
	// sat in the range, which is a different number that happens to be
	// available.
	//
	// TakerKnown says whether it can be read at all. False on any bar that
	// began before we were watching and was not seeded by a venue that
	// reports it: a delta built
	// from half a bar's trades is a wrong delta, and a zero would read as a
	// balanced one.
	TakerBuy   float64 `json:"tb"`
	TakerKnown bool    `json:"tk,omitempty"`

	// TickOnly is false once a tick has been folded into a bar that came from
	// REST, which is the normal state. True means every number here came from
	// the socket alone, so the bar started when we connected rather than when
	// the candle did.
	TickOnly bool `json:"partial"`

	// Gapped marks a bar that opened straight after the feed reconnected, so
	// the tape immediately before it is missing.
	//
	// Only range bars ever set it. A timed bar survives a drop, it closes on
	// the clock regardless, and the REST reseed puts the volume back, but a
	// range bar's boundaries come only from the prints we saw, so a gap can
	// swallow whole bars with nothing left behind to show it happened. This is
	// what the chart draws a seam from.
	Gapped bool `json:"gap,omitempty"`

	// Seq numbers range bars within one aggregator, from 1, and is 0 on a
	// timed bar.
	//
	// A timed bar is placed on the chart by its open time, which is derivable
	// from any timestamp inside it. A range bar has no such handle, its open
	// is wherever the last one closed, so without a number the browser would
	// have to place it by arrival order, and arrival order is not reliable. The
	// session coalesces forming bars and queues closed ones separately, so a
	// forming update can reach the tab after the close of the very bar it
	// describes. Placed by sequence that is harmless; placed by arrival it
	// reopens a candle that has already finished.
	Seq int64 `json:"seq,omitempty"`
}

// Aggregator turns trades into a forming bar, for one interval.
//
// Not safe for concurrent use, deliberately. The owning feed already holds a
// lock covering its aggregators, its book and its snapshot together; a second
// layer of locking inside would buy nothing and introduce an ordering to get
// wrong. Callers serialise, as they do in the Python this ports.
type Aggregator struct {
	iv  domain.Interval
	bar *Bar

	// Bars that completed while we were aggregating. The caller drains these to
	// notice a boundary passed; we keep no history, because REST already has it
	// and a second copy invites the two to disagree.
	rolled []Bar

	// Open time of the most recently completed bar, or 0.
	//
	// This is what stops a bar being reported closed more than once. RollTo
	// releases the forming bar as soon as the local clock passes its boundary,
	// but trades stamped inside that window keep arriving for a moment
	// afterwards, exchange timestamps trail the local clock by however long
	// the frame spent in flight. With no bar held, those late trades would open
	// a fresh bar back at the boundary just closed, which then rolls again, and
	// the caller sees the same candle close several times with a handful of
	// trades in each fragment.
	//
	// Observed live on BTCUSDT 1m: one honest close with 3791 trades followed by
	// three fragments of 16, 9 and 11.
	lastRolledOpenMS int64
	hasRolled        bool
}

func New(iv domain.Interval) (*Aggregator, error) {
	if !iv.Valid() {
		return nil, fmt.Errorf("candles: unknown interval %q", iv)
	}
	return &Aggregator{iv: iv}, nil
}

func (a *Aggregator) Interval() domain.Interval { return a.iv }

// Boundary is the open time of the candle containing atMS.
func (a *Aggregator) Boundary(atMS int64) int64 { return a.iv.Boundary(atMS) }

// Seed folds a candle fetched over REST into the bar being built.
//
// The in-progress candle is the last element of a klines response, and seeding
// from it is what makes the first bar after start-up describe the whole candle
// instead of only the part we were connected for.
//
// It merges rather than replaces, and that is not a refinement, it is the fix
// for a candle that visibly shrank. The caller re-seeds every thirty seconds,
// and the candle REST answers with was computed before the HTTP round trip
// began, so every trade that arrived over the socket while it was in flight is
// newer than the answer. Installing that answer threw those trades away: a spike
// that had already been drawn was rubbed out, the live price was left hanging
// above the candle it belongs to, and the next reseed, by then holding the
// print, drew it again. Nothing had happened in the market. The bar had been
// told to forget.
//
// Merging works because every field of a candle moves one way while it is open.
// The high only rises, the low only falls, and volume, turnover and trade count
// only go up. Neither source can overstate any of them: the socket misses trades
// when it drops frames, REST misses trades newer than its snapshot, and both are
// therefore lower bounds on the same truth. Taking the further-along value of
// each keeps the repair REST is here for, a socket that lost frames comes back
// short and REST is ahead on every count, without losing what REST has not
// caught up to yet.
//
// The open comes from REST outright: a bar the socket started mid-candle opens
// at whatever traded first after we connected, which is not where the candle
// opened. The close comes from whichever source has seen more trades, because
// that is the one standing later in the candle.
//
// The union of the two would be better than either and is not available: with
// only totals to go on there is no way to tell which trades both sources counted.
// This never overstates, which is the direction to be wrong in.
//
// A seed for a different boundary replaces outright. Merging across a boundary
// would fold one candle's extremes into the next one's.
//
// The caller maps its venue's row shape into a Bar. That mapping is where the
// quiet mistake lives: reading the wrong volume column leaves every number
// plausible while the VWAP is wrong by whatever the two columns differ by.
func (a *Aggregator) Seed(b Bar) {
	b.OpenMS = a.Boundary(b.OpenMS)
	b.TickOnly = false

	cur := a.bar
	if cur == nil || cur.OpenMS != b.OpenMS {
		a.bar = &b
		return
	}

	if cur.High > b.High {
		b.High = cur.High
	}
	if cur.Low < b.Low {
		b.Low = cur.Low
	}
	// Read before b.Trades is touched below, or the count that decides this has
	// already been overwritten by the one it is being compared against.
	if cur.Trades > b.Trades {
		b.Close = cur.Close
	}
	if cur.Volume > b.Volume {
		b.Volume = cur.Volume
	}
	if cur.QuoteVolume > b.QuoteVolume {
		b.QuoteVolume = cur.QuoteVolume
	}
	if cur.Trades > b.Trades {
		b.Trades = cur.Trades
	}
	// Taker volume follows volume's rule where the venue sent it: both
	// sources undercount it, so the larger is the better. Where the venue's
	// row has no taker column, the socket's count stands only if the socket
	// has seen at least as much volume as REST has, which is to say it has
	// not missed any of the trades REST knows about.
	switch {
	case b.TakerKnown && cur.TakerKnown:
		if cur.TakerBuy > b.TakerBuy {
			b.TakerBuy = cur.TakerBuy
		}
	case !b.TakerKnown && cur.TakerKnown && cur.Volume >= b.Volume:
		b.TakerBuy = cur.TakerBuy
		b.TakerKnown = true
	}
	a.bar = &b
}

// Add folds one trade in. Zero-priced, negative-quantity and late trades are
// ignored.
//
// A trade with no side, so the bar it lands in no longer knows its taker
// volume. The feed folds with AddSided; this is the Folder method.
func (a *Aggregator) Add(price, qty float64, atMS int64) {
	a.add(price, qty, atMS, false, false)
}

// AddSided folds one trade whose aggressor the venue named: takerBuy is true
// when the buyer took.
func (a *Aggregator) AddSided(price, qty float64, atMS int64, takerBuy bool) {
	a.add(price, qty, atMS, true, takerBuy)
}

func (a *Aggregator) add(price, qty float64, atMS int64, sided, takerBuy bool) {
	if price <= 0 || qty < 0 {
		return
	}
	edge := a.Boundary(atMS)

	if a.bar == nil {
		// Late arrival for a bar already reported closed. Reopening it would
		// contradict what the caller has already been told.
		// hasRolled rather than testing lastRolledOpenMS against zero: epoch is
		// a legitimate bar boundary, and a guard that quietly does nothing for
		// the first bar of the series is the kind that passes every test
		// written after it.
		if a.hasRolled && edge <= a.lastRolledOpenMS {
			return
		}
		// Watched from its first trade only if a bar has closed before it,
		// which means we were here when this one opened. The first bar after
		// connecting was already running.
		a.bar = newBar(edge, price, qty, sided && a.hasRolled, takerBuy)
		return
	}
	switch {
	case edge < a.bar.OpenMS:
		// A trade stamped before the bar we are building. Late delivery, or a
		// clock that moved. Dropping it beats rewriting a closed bar.
		return
	case edge > a.bar.OpenMS:
		a.roll()
		a.bar = newBar(edge, price, qty, sided, takerBuy)
		return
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
	if !sided {
		b.TakerKnown = false
	} else if takerBuy {
		b.TakerBuy += qty
	}
}

func newBar(openMS int64, price, qty float64, known, takerBuy bool) *Bar {
	b := &Bar{
		OpenMS: openMS,
		Open:   price, High: price, Low: price, Close: price,
		Volume: qty, QuoteVolume: price * qty, Trades: 1,
		TickOnly:   true,
		TakerKnown: known,
	}
	if takerBuy {
		b.TakerBuy = qty
	}
	return b
}

// RollTo closes the forming bar if the clock has moved past its boundary.
//
// Without this a market that stops trading leaves the last bar looking current
// forever, because only a trade would have rolled it.
func (a *Aggregator) RollTo(nowMS int64) {
	if a.bar != nil && a.Boundary(nowMS) > a.bar.OpenMS {
		a.roll()
		a.bar = nil
	}
}

// roll moves the forming bar into the rolled buffer and records that its
// boundary is now spoken for.
func (a *Aggregator) roll() {
	if a.bar == nil {
		return
	}
	a.rolled = append(a.rolled, *a.bar)
	if !a.hasRolled || a.bar.OpenMS > a.lastRolledOpenMS {
		a.lastRolledOpenMS = a.bar.OpenMS
	}
	a.hasRolled = true
}

// Forming is the candle in progress, or nil. The returned pointer is the
// aggregator's own; copy it before handing it to another goroutine.
func (a *Aggregator) Forming() *Bar { return a.bar }

// DrainRolled returns the bars that completed since the last call.
func (a *Aggregator) DrainRolled() []Bar {
	out := a.rolled
	a.rolled = nil
	return out
}

// Folder is what internal/feed holds: something that trades go into and closed
// bars come out of.
//
// Two implementations, and the difference between them is what closes a bar.
// Aggregator closes on the clock and can be repaired from the venue's own
// klines; RangeAggregator closes on price travelled and cannot be repaired by
// anything, because no venue publishes the shape.
//
// Seed and RollTo are on the interface even though the range implementation
// does nothing with either. The alternative is for the feed to type-switch
// before every reseed and every housekeeping tick, which puts the knowledge of
// which kinds repair into the caller and spreads it over three call sites.
type Folder interface {
	Interval() domain.Interval
	Add(price, qty float64, atMS int64)
	Seed(b Bar)
	RollTo(nowMS int64)
	Forming() *Bar
	DrainRolled() []Bar
}

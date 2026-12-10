// Range bars, and where their history comes from.
//
// Split out of feed.go, which carried all of this alongside the socket, the
// fan-out and the candle fold. It is the largest single concern in that file
// and the least related to the rest of it: a range bar closes on price
// travelled rather than on the clock, so none of it can be seeded the way a
// timed chart is, /api/candles goes to the venue, and a range bar exists
// nowhere but in the aggregator that folded it.
//
// Most of the length is the tuning, and most of the tuning is comment. That is
// the right ratio here: every number below was arrived at by watching what a
// venue actually returns, and a number without its reasoning is a number the
// next person changes.

package feed

import (
	"context"
	"fmt"
	"math"
	"sort"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// The candles a range span falls back on, finest first, and how many of each.
//
// One interval cannot serve every span. A bar of forty dollars on BTCUSDT closes
// several times a minute, so a thousand minutes is more history than a chart can
// show; a bar of a thousand dollars closes four or five times a day, and those
// same thousand minutes are four bars and an empty chart. The venue caps a
// request at 1500 candles whatever their size, so the way to reach further back
// is to ask for bigger ones: 1500 of them is a day at 1m, five days at 5m, two
// months at 1h and four years at 1d.
//
// So the ladder is climbed until the fold produces a chart rather than a
// handful, and stops at the first interval that does. Finest first because a
// coarser candle is a coarser reconstruction, the walk through four corners
// loses everything inside the candle, and the bigger the candle the more that
// is. See RangeAggregator.Backfill.
var rangeSeedLadder = []domain.Interval{
	domain.I1m, domain.I5m, domain.I15m, domain.I1h, domain.I4h, domain.I1d,
}

const (
	// How many candles one seed asks for.
	//
	// As many as a single call returns: each venue clamps the limit to its own
	// maximum, so asking for the largest gets the most without this having to
	// know what the venue's is. A minute of
	// BTCUSDT covers a few tens of dollars, so a thousand of them is a chart's
	// worth of bars at any span somebody would actually watch, and a handful at
	// a span meant for reading a whole week, which is what the ladder above
	// exists to climb. The alternative to a minute is the tape itself, which no
	// venue serves far enough back to matter: a thousand aggTrades on BTCUSDT is
	// a few seconds.
	rangeSeedKlines = 1500

	// What counts as a chart rather than a handful. Comfortably more than the
	// couple of hundred bars a pane draws on arrival, so the ladder stops at an
	// interval that fills the screen with room to zoom out rather than one that
	// exactly fills it.
	rangeSeedTarget = 300
)

// How many candles the ladder is sized from.
//
// Sixty minutes, not the fifteen hundred the candle path seeds with. All this
// number is for is the median minute of this market, and a chart that is being
// opened right now cares about the recent market rather than yesterday's, so
// the small request is both faster and the more correct one. The big seed is
// fetched only if the decision goes that way.
const rangeProbeKlines = 60

// slowRangeSeed is when building a range chart's history is worth a line in
// the log. Past this, the pane waited on something, usually the venue's
// request budget.
const slowRangeSeed = 10 * time.Second

// rungReach is how large a rung's typical candle has to be, as a share of the
// span, for walking it to be worth a request.
//
// Measured on ZEC on Hyperliquid, 2026-10-01, with the minute moving a median
// of $2.10: a rung whose typical candle was a fifth of the span or less never
// walked out more than 150 bars, against the 300 the ladder is looking for, and
// the first rung over it was the one that got there or came closest.
const rungReach = 0.2

// rungsWorthAsking is the ladder without the rungs that cannot fill a chart.
//
// A candle walked through its four corners closes about as many bars as its
// range is spans, so a rung of candles much smaller than the span gives a
// handful of bars for a whole request, and on Hyperliquid a request is 45 of the
// IP's 1200 a minute. A rung's typical candle is taken from the probe's minute
// grown by the square root of its length, the way a random walk spreads, which
// is close enough to choose with: a rung skipped wrongly costs some accuracy in
// the chart, not the chart.
//
// The first rung is always kept, because a market too young to have history at
// the larger sizes has its fullest chart there, and the last is kept because
// it is the furthest back there is. With nothing to size the market by, the
// whole ladder.
func rungsWorthAsking(span float64, probe []candles.Bar) []domain.Interval {
	moves := make([]float64, 0, len(probe))
	for _, b := range probe {
		if b.High > b.Low {
			moves = append(moves, b.High-b.Low)
		}
	}
	if span <= 0 || len(moves) == 0 {
		return rangeSeedLadder
	}
	sort.Float64s(moves)
	minute := moves[len(moves)/2]

	out := []domain.Interval{rangeSeedLadder[0]}
	last := len(rangeSeedLadder) - 1
	for i, iv := range rangeSeedLadder[1:] {
		minutes := float64(iv.StepMS()) / float64(time.Minute.Milliseconds())
		if i+1 == last || minute*math.Sqrt(minutes) >= rungReach*span {
			out = append(out, iv)
		}
	}
	return out
}

// HoldRange makes this feed fold bars for a range interval, and returns the
// release that stops it.
//
// Range intervals are not in Config.Intervals and cannot be: the span is a
// number the user typed, so the set of them is open. They are created when a
// pane asks and destroyed when the last pane asking goes away, which is the
// same refcount the registry runs over whole feeds one level up.
//
// The tick size is resolved on demand when Run has not got to it yet, because a
// pane can subscribe in the moment between a feed being created and its first
// instrument lookup returning.
func (f *Feed) HoldRange(ctx context.Context, iv domain.Interval) (func(), error) {
	if iv.Kind() != domain.Ranged {
		return nil, fmt.Errorf("feed: %q is not a range interval", iv)
	}

	f.mu.RLock()
	tick := f.tickSize
	f.mu.RUnlock()
	if tick <= 0 {
		f.resolveInstrument(ctx)
		f.mu.RLock()
		tick = f.tickSize
		f.mu.RUnlock()
	}
	if tick <= 0 {
		return nil, fmt.Errorf("feed: %s does not publish a tick size for %s, so a range bar has no height",
			f.cfg.Market.Venue(), f.cfg.Symbol)
	}

	span := float64(iv.RangeTicks()) * tick

	// A span somebody is already watching is joined rather than rebuilt: the
	// bars it has folded are the ones the second pane wants, and building a
	// second aggregator would hand it a chart that disagrees with the first.
	f.mu.Lock()
	_, have := f.aggs[iv]
	if have {
		f.rangeRefs[iv]++
	}
	f.mu.Unlock()

	if !have {
		a, err := f.seedRange(ctx, iv, span)
		if err != nil {
			return nil, err
		}
		// A pane that moved on while its history was in flight. seedRange
		// treats a failed fetch as a thinner chart rather than an error, which
		// is right for a venue that refused, and wrong here: what it built from
		// the fetches that were cut short is empty or nearly so, and installed,
		// it is the chart every pane that asks for this span afterwards joins.
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		r, ranged := a.(*candles.RangeAggregator)

		f.mu.Lock()
		// Another pane may have asked for this same span while the klines were
		// in flight. Theirs is already folding prints; ours is thrown away.
		if _, raced := f.aggs[iv]; !raced {
			// What the socket printed meanwhile, folded under the same lock that
			// installs the aggregator, so no print falls between.
			if ranged {
				r.Continue(f.recent)
			}
			f.aggs[iv] = a
		}
		f.rangeRefs[iv]++
		f.mu.Unlock()
	}

	var once sync.Once
	return func() {
		once.Do(func() {
			f.mu.Lock()
			defer f.mu.Unlock()
			if f.rangeRefs[iv] <= 1 {
				delete(f.rangeRefs, iv)
				delete(f.aggs, iv)
				return
			}
			f.rangeRefs[iv]--
		})
	}, nil
}

// seedRange builds the aggregator a range pane opens on, history and all.
//
// The history is folded before the aggregator is installed, because the
// alternative is history arriving behind live prints and having to be spliced
// under bars already drawn. Everything here is a round trip to the venue and
// none of it holds the feed's lock.
//
// The venue's candles are walked, climbing the ladder of candle sizes until one
// of them reaches back far enough to fill a chart.
//
// A failure at every step is not fatal: the pane then gets an empty chart that
// fills from the socket, which is what every range chart did before any of this
// existed.
func (f *Feed) seedRange(ctx context.Context, iv domain.Interval, span float64) (candles.Folder, error) {
	started := time.Now()
	// Logged at info when slow, because the reason is never in the pane.
	defer func() {
		if took := time.Since(started); took >= slowRangeSeed {
			f.log.Info("range history was slow", "interval", iv, "took", took.Round(time.Millisecond))
		}
	}()
	a, err := candles.NewRange(iv, span)
	if err != nil {
		return nil, err
	}

	// A short probe of recent candles, which is all the choice below needs: how
	// far this market moves in a minute, against the span of one bar.
	probe, err := exchange.Klines(ctx, f.cfg.Market, f.cfg.Symbol, rangeSeedLadder[0], rangeProbeKlines, 0, 0)
	if err != nil {
		f.log.Warn("range history: no candles to size the market by", "interval", iv, "err", err)
	}

	// The ladder. Each rung gets its own aggregator because a fold cannot be
	// undone, Backfill refuses one that has already folded anything, and the
	// best rung is kept rather than the last, so a market that has no more
	// history to give still gets the fullest chart there was.
	var best candles.Folder
	bestN := 0
	for _, seed := range rungsWorthAsking(span, probe) {
		src, err := exchange.Klines(ctx, f.cfg.Market, f.cfg.Symbol, seed, rangeSeedKlines, 0, 0)
		if err != nil {
			f.log.Warn("range history: a seed would not come back",
				"interval", iv, "seed", seed, "err", err)
			break
		}
		if len(src) == 0 {
			continue
		}
		rung, err := candles.NewRange(iv, span)
		if err != nil {
			return nil, err
		}
		n := rung.Backfill(bridged(src, seed.StepMS(), probe, time.Now().UnixMilli()))
		if n > bestN {
			best, bestN = rung, n
		}
		if n >= rangeSeedTarget {
			f.log.Debug("range history walked out of candles", "interval", iv,
				"seed", seed, "from", len(src), "bars", n, "covers", rung.Covers(),
				"took", time.Since(started))
			return rung, nil
		}
	}
	if best != nil {
		f.log.Debug("range history walked out of candles, as far back as the venue goes",
			"interval", iv, "bars", bestN, "took", time.Since(started))
		return best, nil
	}
	return a, nil
}

// cutRangeBars closes whatever range bar is open on every range aggregator,
// and marks the next one as following a gap.
//
// Called when a socket drops. A timed bar survives a drop, it closes on the
// clock either way and the reseed puts its volume back, but a range bar's
// boundaries exist only in the prints we saw, so a bar left open across the
// hole would silently merge the tape from both sides of it and be drawn as an
// ordinary candle. There is nothing to fetch that would repair it.
func (f *Feed) cutRangeBars() {
	var out []Update

	f.mu.Lock()
	for iv, a := range f.aggs {
		r, ok := a.(*candles.RangeAggregator)
		if !ok {
			continue
		}
		r.MarkGap()
		for _, b := range r.DrainRolled() {
			bar := b
			out = append(out, Update{Kind: "candle", Interval: iv, Bar: &bar, Final: true})
		}
	}
	f.mu.Unlock()

	for _, u := range out {
		f.publish(u)
	}
}

// bridged is the candles a range history is walked out of: the rung's
// finished candles, then the finished minutes from where the last of them
// closed, from the probe already in hand.
//
// Never the candle still forming. Its walk is stamped across the whole of its
// interval, so past the present, and it covers ground the live prints then
// cover again: the chart opened on a short bar where the history was cut,
// then bars that ran back in time over prices it had already drawn. Seen on
// BTC at forty dollars a bar, three stubs at the moment the pane was opened.
// Without it the history ends where the venue's candles last closed, and the
// prints the feed holds take it from there; see Continue.
//
// The minutes close the hole a coarse rung would leave, up to an hour of a
// market missing between its last candle and the live tape. Only when they
// reach back to where the rung ends, so nothing is skipped between them.
func bridged(src []candles.Bar, step int64, minutes []candles.Bar, nowMS int64) []candles.Bar {
	out := finished(src, step, nowMS)
	if len(out) == 0 || step <= 0 {
		return out
	}
	end := out[len(out)-1].OpenMS + step
	var tail []candles.Bar
	for _, m := range finished(minutes, domain.I1m.StepMS(), nowMS) {
		if m.OpenMS >= end {
			tail = append(tail, m)
		}
	}
	if len(tail) == 0 || tail[0].OpenMS != end {
		return out
	}
	return append(out, tail...)
}

// finished is src less any candle that has not closed by nowMS.
func finished(src []candles.Bar, step int64, nowMS int64) []candles.Bar {
	out := make([]candles.Bar, 0, len(src))
	for _, b := range src {
		if step > 0 && b.OpenMS+step > nowMS {
			continue
		}
		out = append(out, b)
	}
	return out
}

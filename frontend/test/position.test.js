/**
 * The arithmetic a chart draws levels with.
 *
 * Small, pure, and load-bearing: every R on screen, every reward:risk figure,
 * and where a level in the hand is drawn come out of this file. Pinned before
 * Phase 3 moves anything near it.
 */
import { describe, it, expect } from 'vitest'
import { wrongSide } from '../src/features/ticket/levels.js'
import {
  proposeLevels,
  positionPnl,
  rewardRisk,
  carriedLevels,
  levelSpan,
  blendEntry,
  exitFor,
  exitLost,
  atLiveMark,
  SL_ATR,
  TP_ATR,
} from '../src/features/ticket/position.js'

// A series with a constant $250 range on every bar, so the ATR is exactly 250.
//
// 250 rather than a rounder number on purpose: the no-ATR fallback is 0.002 of
// the entry, which at 50000 is exactly 100, and a fixture with a 100 range
// would pass whether the ATR was measured or quietly missed.
function bars(n = 60, close = 50000, range = 250) {
  const high = new Float64Array(n)
  const low = new Float64Array(n)
  const c = new Float64Array(n)
  const open = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    c[i] = close
    open[i] = close
    high[i] = close + range / 2
    low[i] = close - range / 2
  }
  return { n, open, high, low, close: c, t0: 0, step: 60000, formingIndex: null }
}

describe('proposeLevels', () => {
  it('offers 3 ATR out and 1.5 ATR back, which is 2R', () => {
    const { tp, sl } = proposeLevels(bars(), 'long', 50000)
    expect(tp - 50000).toBeCloseTo(TP_ATR * 250, 6)
    expect(50000 - sl).toBeCloseTo(SL_ATR * 250, 6)
    expect((tp - 50000) / (50000 - sl)).toBeCloseTo(2, 6)
  })

  it('puts them the other way up for a short', () => {
    const { tp, sl } = proposeLevels(bars(), 'short', 50000)
    expect(tp).toBeLessThan(50000)
    expect(sl).toBeGreaterThan(50000)
  })

  // The forming bar's high and low are still moving, so an ATR that included it
  // would change between one frame and the next.
  it('measures off the last closed bar rather than the one still forming', () => {
    const quiet = bars(60, 50000, 250)
    const withWildForming = { ...quiet, formingIndex: quiet.n - 1 }
    withWildForming.high = Float64Array.from(quiet.high)
    withWildForming.low = Float64Array.from(quiet.low)
    withWildForming.high[quiet.n - 1] = 90000
    withWildForming.low[quiet.n - 1] = 10000

    const calm = proposeLevels(quiet, 'long', 50000)
    const noisy = proposeLevels(withWildForming, 'long', 50000)
    expect(noisy.tp).toBeCloseTo(calm.tp, 6)
  })

  it('answers no levels rather than NaN when there is no entry to work from', () => {
    expect(proposeLevels(bars(), 'long', 0)).toEqual({ tp: 0, sl: 0 })
    expect(proposeLevels(null, 'long', 50000)).toEqual({ tp: 0, sl: 0 })
  })

  // A series shorter than the ATR warm-up still has to offer something to take
  // hold of, and a fraction of the entry is the honest stand-in.
  it('falls back to a fraction of the entry on a series too short to warm an ATR', () => {
    const { tp, sl } = proposeLevels(bars(3), 'long', 50000)
    expect(Number.isFinite(tp)).toBe(true)
    expect(Number.isFinite(sl)).toBe(true)
    expect(tp).toBeGreaterThan(50000)
    expect(sl).toBeLessThan(50000)
  })
})

describe('positionPnl', () => {
  const long = { side: 'long', entry: 50000, sl: 49000, tp: 53000 }

  it('reads a move in favour as positive for a long', () => {
    const { abs, pct, r } = positionPnl(long, 51000)
    expect(abs).toBe(1000)
    expect(pct).toBeCloseTo(2, 6)
    expect(r).toBeCloseTo(1, 6)
  })

  it('reads the same move as a loss for a short', () => {
    const short = { side: 'short', entry: 50000, sl: 51000 }
    expect(positionPnl(short, 51000).abs).toBe(-1000)
    expect(positionPnl(short, 51000).r).toBeCloseTo(-1, 6)
  })

  // R is the only figure that compares across trades, and with no stop there is
  // no risk to divide by. NaN rather than zero or Infinity, because the chart
  // draws a gap for NaN and would draw a number for either of the others.
  it('answers NaN for R when there is no stop to measure against', () => {
    expect(positionPnl({ side: 'long', entry: 50000, sl: 50000 }, 51000).r).toBeNaN()
  })
})

describe('rewardRisk', () => {
  it('is the target distance over the stop distance', () => {
    expect(rewardRisk({ side: 'long', entry: 100, tp: 130, sl: 90 })).toBeCloseTo(3, 6)
  })

  it('is NaN rather than Infinity with no stop', () => {
    expect(rewardRisk({ side: 'long', entry: 100, tp: 130, sl: 100 })).toBeNaN()
  })
})

describe('carriedLevels', () => {
  const long = { side: 'long', entry: 50000, tp: 53000, sl: 49000, tpSet: true, slSet: true }

  it('draws the carried level at the hand and leaves the other where it is', () => {
    expect(carriedLevels(long, { which: 'tp', price: 54000 })).toEqual({ tp: 54000, sl: 49000 })
    expect(carriedLevels(long, { which: 'sl', price: 48000 })).toEqual({ tp: 53000, sl: 48000 })
  })

  it('draws both where they are with nothing in the hand', () => {
    expect(carriedLevels(long, null)).toEqual({ tp: 53000, sl: 49000 })
  })

  // The reported one: a short's stop pulled below the market stopped at the
  // market and stayed there, refused before it was let go of. It follows the
  // hand now, and the release is what says no.
  it('follows the hand past the market on a filled short', () => {
    const short = { side: 'short', entry: 100, mark: 90, pending: false, tp: 0, sl: 105 }
    const hand = { which: 'sl', price: 85 }
    expect(carriedLevels(short, hand).sl).toBe(85)
    expect(wrongSide(short, 'sl', 85, short.mark)).toBe('A stop on a short goes above the market price')
  })

  // Every wrong side, both levels, both ways up, before and after a fill: the
  // line is where the hand is. Whether it is kept is the release's question.
  it('follows the hand on the wrong side of anything', () => {
    const cases = [
      { side: 'long', entry: 100, tp: 105, sl: 95, pending: true },
      { side: 'short', entry: 100, tp: 95, sl: 105, pending: true },
      { side: 'long', entry: 100, mark: 110, tp: 120, sl: 95, pending: false },
      { side: 'short', entry: 100, mark: 90, tp: 80, sl: 105, pending: false },
    ]
    for (const p of cases) {
      for (const which of ['tp', 'sl']) {
        for (let price = 80; price <= 120; price += 2.5) {
          expect(carriedLevels(p, { which, price })[which]).toBe(price)
        }
      }
    }
  })

  it('does not mutate the position it was given', () => {
    const before = { ...long }
    carriedLevels(long, { which: 'tp', price: 40000 })
    expect(long).toEqual(before)
  })
})

describe('levelSpan', () => {
  // The chart draws price downwards, so a higher price is a smaller y. The
  // projection here is the simplest one with that property.
  const toY = (price) => 1000 - price

  it('spans from the highest level to the lowest, whatever order they arrive in', () => {
    expect(levelSpan([100, 300, 200], toY)).toEqual({ top: 700, bottom: 900 })
    expect(levelSpan([300, 100, 200], toY)).toEqual({ top: 700, bottom: 900 })
  })

  it('pads both edges, so a pointer just outside the outermost line is still on it', () => {
    expect(levelSpan([100, 300], toY, 6)).toEqual({ top: 694, bottom: 906 })
  })

  // An order with no stop is an ordinary state, a market fill leaves one,
  // and it has to remain clickable. With one level the span is the padding, so
  // this answers exactly what a "near the line" test would have.
  it('collapses to the padding around a lone level', () => {
    expect(levelSpan([200, 0, 0], toY, 6)).toEqual({ top: 794, bottom: 806 })
  })

  it('ignores levels that are not set rather than spanning down to zero', () => {
    expect(levelSpan([200, 0, 100], toY)).toEqual({ top: 800, bottom: 900 })
  })

  it('answers nothing when there is nothing to span', () => {
    expect(levelSpan([], toY)).toBe(null)
    expect(levelSpan([0, 0, 0], toY)).toBe(null)
  })
})

// The number that makes a second entry legible.
//
// An exchange holds one position per market, so a second fill does not sit
// beside the first: both net into one position at a weighted average, and the
// two prices actually paid stop existing. The chart draws this before the fill
// so the line that survives is already where it is going.
describe('blendEntry', () => {
  it('averages two equal fills to the midpoint', () => {
    // The case that prompted this: short 1 at 100,000, short 1 more at
    // 102,000, and the exchange holds 2 at 101,000.
    expect(blendEntry(1, 100_000, 1, 102_000)).toBe(101_000)
  })

  it('weights by size rather than counting fills', () => {
    // 3 at 100,000 and 1 at 104,000 is 101,000, not the 102,000 an unweighted
    // average of the two prices would give. Getting this wrong would draw a
    // line a thousand dollars from where the venue puts it.
    expect(blendEntry(3, 100_000, 1, 104_000)).toBe(101_000)
  })

  it('leaves the entry alone when the addition is tiny', () => {
    const blended = blendEntry(1000, 100, 1, 200)
    expect(blended).toBeGreaterThan(100)
    expect(blended).toBeLessThan(100.1)
  })

  it('is zero when nothing is held, which is an ordinary first entry', () => {
    // Zero rather than the order's own price, because the caller draws this as
    // a second line and a first entry has no second line to draw.
    expect(blendEntry(0, 0, 1, 100_000)).toBe(0)
    expect(blendEntry(0, 100_000, 1, 102_000)).toBe(0)
  })

  it('keeps the held entry when there is nothing to add', () => {
    expect(blendEntry(2, 101_000, 0, 0)).toBe(101_000)
    expect(blendEntry(2, 101_000, 1, 0)).toBe(101_000)
  })

  it('reads a short position held as a negative size', () => {
    // Venues report a short either as a negative quantity or as a positive one
    // with a side beside it. The average is the same arithmetic either way, so
    // the sign must not reach it.
    expect(blendEntry(-1, 100_000, 1, 102_000)).toBe(101_000)
  })

  it('survives prices and sizes that are not numbers', () => {
    // Called every frame while an entry is dragged, off a position the venue
    // may not have answered for yet. NaN here would paint a line at NaN.
    expect(blendEntry(NaN, 100_000, 1, 102_000)).toBe(0)
    expect(blendEntry(1, 100_000, NaN, 102_000)).toBe(100_000)
    expect(blendEntry(1, 100_000, 1, NaN)).toBe(100_000)
  })
})

// An order on the other side of an open position, market or limit alike. It
// closes, it never turns the position around, and it is sized in the
// position's own units.
describe('exitFor', () => {
  const heldLong = { side: 'buy', qty: 0.002 }
  const heldShort = { side: 'sell', qty: -0.5 }

  it('is no exit on the same side, or with nothing open', () => {
    expect(exitFor(heldLong, 'long', 50, 64_000)).toBe(null)
    expect(exitFor(null, 'short', 50, 64_000)).toBe(null)
    expect(exitFor({ side: 'buy', qty: 0 }, 'short', 50, 64_000)).toBe(null)
  })

  it('takes the whole position when no size is typed', () => {
    expect(exitFor(heldLong, 'short', 0, 64_000)).toEqual({ qty: 0.002 })
    expect(exitFor(heldShort, 'long', 0, 3_000)).toEqual({ qty: 0.5 })
  })

  it('never takes more than is open, whatever size was typed', () => {
    // 500 dollars of a 128 dollar position.
    expect(exitFor(heldLong, 'short', 500, 64_000)).toEqual({ qty: 0.002 })
  })

  it('takes part of it when less is typed', () => {
    expect(exitFor(heldLong, 'short', 64, 64_000)).toEqual({ qty: 0.001 })
  })

  // A staged exit carries the whole position's value at its own entry, and is
  // sent at that same entry. It has to come back as the whole position, to
  // within float noise the lot step floors away, and not a step short of it.
  it('comes back whole when a staged exit is sent at its own price', () => {
    for (const price of [64_000.1, 0.08402, 3_117.37]) {
      const staged = exitFor(heldLong, 'short', 0, price).qty * price
      expect(exitFor(heldLong, 'short', staged, price).qty).toBeCloseTo(0.002, 12)
    }
  })

  it('has no answer without a price', () => {
    expect(exitFor(heldLong, 'short', 50, NaN)).toBe(null)
    expect(exitFor(heldLong, 'short', 50, 0)).toBe(null)
  })
})

// The positions row between account frames: the venue's PnL, moved by what the
// venue's own mark has done since.
describe('atLiveMark', () => {
  const long = { side: 'buy', qty: 0.01, entry: 60_000, mark: 61_000, upnl: 9.8, at_ms: 1_000 }
  const short = { side: 'sell', qty: 2, entry: 3_000, mark: 2_900, upnl: 199.5, at_ms: 1_000 }

  it('moves a long with the mark, keeping what the venue put in its figure', () => {
    const moved = atLiveMark(long, { mark: 61_500, at_ms: 2_000 })
    expect(moved.mark).toBe(61_500)
    // 9.8 from the venue, which is not quite (61,000 - 60,000) x 0.01, plus 5.
    expect(moved.upnl).toBeCloseTo(14.8, 10)
  })

  it('moves a short the other way', () => {
    expect(atLiveMark(short, { mark: 2_950, at_ms: 2_000 }).upnl).toBeCloseTo(99.5, 10)
  })

  // Propr's daemon already moves the figure to Propr's own mark every second.
  // Carried again here to Hyperliquid's, it would drift from Propr's screen.
  it('leaves a Propr position at the figure worked out from Propr\'s mark', () => {
    const propr = { ...long, venue: 'propr' }
    expect(atLiveMark(propr, { mark: 61_500, at_ms: 2_000 })).toBe(propr)
  })

  it('keeps the venue figure when the mark is older than the position', () => {
    expect(atLiveMark(long, { mark: 61_500, at_ms: 500 })).toBe(long)
  })

  it('keeps the venue figure without a mark on either side', () => {
    expect(atLiveMark(long, undefined)).toBe(long)
    expect(atLiveMark(long, { rate: 0.0001, at_ms: 2_000 })).toBe(long)
    const unmarked = { ...long, mark: 0 }
    expect(atLiveMark(unmarked, { mark: 61_500, at_ms: 2_000 })).toBe(unmarked)
  })

  it('takes a position with no time of its own at any mark', () => {
    const untimed = { ...long, at_ms: 0 }
    expect(atLiveMark(untimed, { mark: 61_100, at_ms: 5 }).upnl).toBeCloseTo(10.8, 10)
  })
})

// A close staged against a position is only ever sent as a close. Found live: a
// limit close left on the chart while the long was stopped out would have gone
// out as a new short.
describe('exitLost', () => {
  const long = { side: 'buy', qty: 74, entry: 0.08089 }
  const close = { side: 'short', entry: 0.08117, exit: true }

  it('holds while the position it closes is open', () => {
    expect(exitLost(close, long)).toBe(false)
  })

  it('is lost once that position has closed', () => {
    expect(exitLost(close, null)).toBe(true)
    expect(exitLost(close, { ...long, qty: 0 })).toBe(true)
  })

  it('is lost when the position turned around to the plan side', () => {
    expect(exitLost(close, { side: 'sell', qty: 50, entry: 0.081 })).toBe(true)
  })

  it('never applies to a plan staged to open a position', () => {
    expect(exitLost({ side: 'short', entry: 0.08117 }, null)).toBe(false)
    expect(exitLost(null, null)).toBe(false)
  })
})

// Time and price to pixels, as the drawings read them.

import { useMemo } from 'react'
import { anchoredVwapBands } from '../lib/indicators'
import { barTime, indexAtTime } from '../../market/series.ts'
import { tag } from './geometry.js'

export function useChartMap({
  bars, firstVisible, lastVisible, toX, toY, toIndex, toPrice, bw, plot, dp, priceW, avwapStyle,
}) {
  // The whole of what a drawing knows about this chart: time and price in, pixels
  // out, and back again. Everything in features/chart/lib/drawings.js is written against this and
  // nothing else, which is what lets the same code paint a finished trend line and
  // the rubber band of one still being dragged.
  //
  // `x` lands on the centre of a bar's slot, where the candle is drawn, so a line
  // anchored to a bar touches the candle rather than the gap beside it, and `t`
  // takes the same half-bar back off, so clicking a point and reading it back gives
  // the point you clicked.
  //
  // On a range series there is no step to divide by, see features/market/series.ts, so
  // time and index convert through the per-bar `times` array instead. `x` costs
  // a binary search rather than a division, which is why it goes through
  // `indexAtTime` rather than being inlined: every drawing on the chart is
  // anchored in time, so this runs a few hundred times a frame.
  // The anchored VWAP drawing's line, on screen, for a given anchor time.
  //
  // Here rather than in the drawing because it is the one drawing that is
  // computed from the bars, and the drawings module keeps to time and price.
  // The anchor bar is the one containing the anchor time, which the pointer
  // snaps to that bar's open when it places one.
  //
  // Nothing, rather than a line, when the anchor is older than the history
  // loaded: the volume traded before the first bar would be missing from both
  // sums, and that is a different average presented as this one. Panning left
  // loads the rest, and the line appears once its first bar is there.
  //
  // Cached per anchor for as long as the bars are the same bars, so a chart
  // with several of these is a sum per anchor per update, not per frame.
  //
  // `keep` is false for the one still being aimed, which follows the pointer
  // across every bar it passes. That one gets a single slot of its own, so the
  // cache holds the anchors that were put down and nothing a sweep went past.
  const anchoredPath = useMemo(() => {
    const cache = new Map()
    let aimed = { t: NaN, a: null }
    const build = (t) => {
      let from = -1
      if (bars.n && isFinite(t)) {
        if (bars.times) from = t < bars.times[0] ? -1 : Math.floor(indexAtTime(bars, t))
        else from = Math.floor((t - bars.t0) / bars.step + 1e-9)
      }
      return from >= 0 && from < bars.n ? { from, ...anchoredVwapBands(bars, from) } : null
    }
    return (t, keep = true) => {
      let a
      if (cache.has(t)) a = cache.get(t)
      else if (keep) cache.set(t, (a = build(t)))
      else {
        if (aimed.t !== t) aimed = { t, a: build(t) }
        a = aimed.a
      }
      if (!a) return null
      const out = []
      const lo = Math.max(a.from, firstVisible - 1)
      const hi = Math.min(bars.n - 1, lastVisible + 1)
      for (let i = lo; i <= hi; i++) {
        const v = a.vwap[i]
        if (!isFinite(v)) continue
        // Each band as a pair of screen heights, NaN while the anchor is too young
        // to have one, which the painter reads as the pen lifting.
        const bands = a.upper.map((up, b) => ({ up: toY(up[i]), lo: toY(a.lower[b][i]) }))
        out.push({ x: toX(i) + bw / 2, y: toY(v), v, live: i === bars.n - 1, bands })
      }
      return out
    }
  }, [bars, firstVisible, lastVisible, toX, toY, bw])

  const map = useMemo(() => ({
    x: (t) => toX(bars.times ? indexAtTime(bars, t) : (t - bars.t0) / bars.step) + bw / 2,
    // Time to bar number, without going through pixels. The measure tool wants
    // a count of bars between two anchors, and on a range series that is a
    // difference of indices rather than a division by a step.
    i: (t) => (bars.times ? indexAtTime(bars, t) : (t - bars.t0) / bars.step),
    y: toY,
    t: (x) => {
      const i = toIndex(x) - 0.5
      // Range bars have nothing between them to interpolate across: the bar is
      // the unit, so the index rounds to one before it is read back as a time.
      if (bars.times) return barTime(bars, Math.round(i))
      return bars.t0 + i * bars.step
    },
    p: toPrice,
    plot,
    dp,
    step: bars.step,
    // The width of one bar in time, for the things that need a duration rather
    // than a boundary. On a range series it is the median bar so far, because
    // there is no constant to give: the whole point of the shape is that bars
    // take as long as they take.
    times: bars.times,
    tag: (g, y, text, colour) => tag(g, plot.x + plot.w, y, priceW, text, colour),
    avwap: anchoredPath,
    // How the anchored VWAPs are drawn, from the gear on their row in the
    // indicators dialog.
    avwapStyle,
  }), [toX, toY, toIndex, toPrice, plot, bw, bars, dp, priceW, anchoredPath, avwapStyle])

  return map
}

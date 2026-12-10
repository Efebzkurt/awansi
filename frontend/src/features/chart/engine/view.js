// Where a pane's view goes when the series under it changes where it starts,
// and how far a pan or a wheel may take it.
//
// Pure, and apart from ChartPane, for the reason geometry.js is: the chart
// addresses bars by index, every index is counted from the series' first bar,
// and getting this wrong does not throw. It draws a pane with the axis and the
// live price on it and no candles, which is what it drew.

import { clamp } from './geometry.js'
import { MIN_BARS, MAX_BARS, OPEN_BARS, RIGHT_MARGIN } from './layout.js'

/**
 * The view a pan or a wheel asked for, kept where there is something to see.
 *
 * The widest it goes is the whole series, or the width a chart opens at where
 * the series is shorter than that. Capping it at the series alone was the bug:
 * a market listed a few weeks ago opened at the usual width and the first pan
 * snapped it to the few dozen bars it had, which is a sevenfold zoom nobody
 * asked for, and the wheel could not take it back out.
 *
 * @param {number} start the first bar index on screen, fractional
 * @param {number} count how many bars wide the window is
 * @param {number} n how many bars the series has
 */
export function clampView(start, count, n) {
  const c = clamp(count, MIN_BARS, Math.min(MAX_BARS, Math.max(MIN_BARS, OPEN_BARS, n)))
  if (n < c) {
    // Fewer bars than the window, so every one of them fits and the pan only
    // slides them along. Between the first bar at the left edge and the newest
    // where a chart that follows the market puts it, RIGHT_MARGIN short of the
    // right. The bounds below assume a series wider than the window: applied
    // here, one drag pushed ANT's twenty daily bars off the left of the pane.
    return { start: clamp(start, Math.min(-c * 0.5, n - c * (1 - RIGHT_MARGIN)), 0), count: c }
  }
  // Left bound keeps at least a few bars on screen; right bound allows scrolling
  // into the empty space after the newest candle, which is where live prints.
  const maxStart = n - c * (1 - RIGHT_MARGIN * 2)
  return { start: clamp(start, -c * 0.5, Math.max(0, maxStart) + c * RIGHT_MARGIN), count: c }
}

/**
 * Keep a view on the same moment when the series' first bar moves.
 *
 * Bar `i` of a timed series opens at `t0 + i * step`, so a view is a window of
 * indices, and indices only mean a time relative to `t0`. When `t0` moves, the
 * same window of indices is a different stretch of the market, and the view
 * has to move by exactly the bars `t0` moved to stay where it was.
 *
 * Both directions. A page of older history moves `t0` earlier, and the view
 * moves right by the page. A refetch moves it later: the repair after a
 * reconnect replaces a series that had paged back with a single fresh page,
 * so `t0` jumps forward by at least a page and the series is shorter. Holding
 * only the first case was the bug. The view kept indices from the longer
 * series, pointed past the end of the new one, and the pane drew its price
 * axis over nothing until a wheel clamped it back.
 *
 * When the moment the view was on is not in the new series at all, somebody
 * was away longer than the pages that came back, there is nothing to hold, and
 * the view goes to the live edge where a new chart would open. An empty pane is
 * never the right answer to a series that has bars in it.
 *
 * @param {{ start: number, count: number }} view
 * @param {number} wasT0 the first bar's time before the change
 * @param {{ t0: number, step: number, n: number }} series after the change
 * @returns the same view when nothing moved, a new one when it did
 */
export function holdView(view, wasT0, series) {
  if (wasT0 == null || !series?.step || series.t0 === wasT0) return view
  const shift = Math.round((wasT0 - series.t0) / series.step)
  if (!shift) return view

  const start = view.start + shift
  if (start < series.n && start + view.count > 0) return { ...view, start }
  // The same anchor the follow effect uses for a timed chart: the newest bar
  // 88% across, clamped at bar zero because there is nothing before it.
  return { ...view, start: Math.max(0, series.n - view.count * 0.88) }
}

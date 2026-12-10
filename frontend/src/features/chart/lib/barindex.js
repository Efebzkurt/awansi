// Which candle a moment belongs to, for anything drawn at a time rather than
// at a bar: the trade markers on the chart.

import { indexAtTime } from '../../market/series.ts'

// Which bar a moment falls in. Bars are stamped by their open, so this floors rather
// than rounds: a trade opened four minutes into a 5m candle belongs to that candle,
// not to the next one.
//
// A range series has no step to divide by, its bars are as long as the market made
// them, so there the answer is a search over the times it carries. Without this the
// division was by zero: every trade marker on a range chart resolved to an index of
// plus or minus infinity, which the chart then placed at a pixel of NaN and drew
// nowhere. See features/market/series.ts.
export function barIndexAt(bars, ms) {
  if (bars.times) return indexAtTime(bars, ms)
  if (!bars.step) return 0
  return Math.floor((ms - bars.t0) / bars.step)
}

// Wilder's Average True Range, ported from the Python research code this grew
// out of and now the only copy of it.
//
// Same rule as the VWAP port: what pins the numbers is test/indicators.check.mjs,
// which recomputes it from Wilder's definition rather than from this source.
// Wilder smoothing (RMA) is an EMA with alpha = 1/period, *not* a simple moving
// average. The two differ materially and mixing them up silently changes every stop
// distance, which is exactly what this is used for here.

export const ATR_PERIOD = 14

// How many bars back to start the smoothing.
//
// RMA is recursive, so an exact ATR runs from the seed at the start of the series.
// It is also an EMA, which forgets: at alpha = 1/14 the seed's weight after 250 bars
// is (13/14)^236, about 1e-8. So a windowed ATR is not an approximation of the full
// one at any precision the price scale can express, and it costs 250 iterations
// instead of seven hundred thousand.
const WARMUP = 250

// ATR at bar `end`, or NaN before the smoothing has a seed, an unwarmed indicator
// must not be tradeable.
//
// The seed lands on bar `period - 1`, matching `rma` in the Python: that bar is the
// mean of the first `period` true ranges and is the first bar with a value at all.
// Requiring one more bar than that would look like caution and would just be a
// second, quieter definition of the same indicator.
export function atrAt(bars, end, period = ATR_PERIOD, warmup = WARMUP) {
  end = Math.min(end, bars.n - 1)
  const start = Math.max(0, end - warmup)
  const n = end - start + 1
  if (n < period) return NaN

  // True range: the greatest of the bar's own range and its two gap-adjusted ones.
  // Only bar zero of the whole series genuinely has no previous close; a window that
  // starts later still has one sitting just off its left edge, and using it keeps the
  // first true range in the window from understating a gap.
  const tr = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const i = start + k
    const range = bars.high[i] - bars.low[i]
    if (i === 0) {
      tr[k] = range
      continue
    }
    const prevClose = bars.close[i - 1]
    tr[k] = Math.max(range, Math.abs(bars.high[i] - prevClose),
                     Math.abs(bars.low[i] - prevClose))
  }

  // Seeded with the simple mean of the first `period` values, matching Wilder's
  // original formulation and TradingView's ta.rma.
  let value = 0
  for (let k = 0; k < period; k++) value += tr[k]
  value /= period

  const alpha = 1 / period
  for (let k = period; k < n; k++) value += alpha * (tr[k] - value)
  return value
}

// Indicators drawn on the price scale, over the candles: bands, channels, the
// cloud, and the levels a session leaves behind. See lib/indicators.js.

import { blank, ema, atr } from './core.js'
import { DEFAULT_BANDS, MIN_BAND_BARS } from '../vwap.js'

/**
 * Bollinger bands: a simple moving average with a standard deviation either side.
 *
 * The deviation is the **population** one, divided by `period`, not `period - 1`.
 * That is what TradingView's `ta.stdev` computes, and the difference at period 20 is
 * about 2.6% of the band width: enough to move where a touch looks like it happened.
 *
 * Computed from the sum of squares rather than a second pass. The subtraction can go
 * very slightly negative on a window where every value is identical, so it is clamped
 * at zero before the root, a flat window has no dispersion, and NaN there would blank
 * the band on exactly the bars that are easiest to read.
 */
export function bollinger(close, n, period = 20, mult = 2) {
  const mid = blank(n)
  const up = blank(n)
  const lo = blank(n)
  if (period < 1 || n < period) return { mid, up, lo }

  let sum = 0
  let sumSq = 0
  for (let i = 0; i < n; i++) {
    sum += close[i]
    sumSq += close[i] * close[i]
    if (i >= period) {
      sum -= close[i - period]
      sumSq -= close[i - period] * close[i - period]
    }
    if (i >= period - 1) {
      const mean = sum / period
      const variance = Math.max(0, sumSq / period - mean * mean)
      const sd = Math.sqrt(variance) * mult
      mid[i] = mean
      up[i] = mean + sd
      lo[i] = mean - sd
    }
  }
  return { mid, up, lo }
}

/**
 * Volume-weighted average price from a chosen bar to each bar after it.
 *
 * The same identity session VWAP rests on, `sum(turnover) / sum(volume)`, with the
 * same turnover: exact on bars folded from live trades, the typical price times
 * volume on bars from the venue's history. See the head of `indicators.js`.
 *
 * Because both parts are plain sums, the line does not depend on the timeframe it is
 * drawn at: anchoring to the same moment on the 1m and the 1h gives the same number.
 *
 * Bars with no volume contribute nothing and hold the previous value, which is what
 * should happen, a minute with no trades did not change the average price paid.
 */
export function anchoredVwap(series, from) {
  const n = series.n
  const out = blank(n)
  const start = Math.max(0, Math.min(from, n - 1))
  let vol = 0
  let turn = 0
  for (let i = start; i < n; i++) {
    vol += series.volume[i]
    turn += series.turnover[i]
    if (vol > 0) out[i] = turn / vol
  }
  return out
}

/**
 * The anchored VWAP with the standard deviation bands the session VWAP carries.
 *
 * The same rule as `sessionVwap` in lib/vwap.js, with the anchor where the session
 * open would be: each bar's own VWAP is one observation, weighted by its volume,
 * and the dispersion is taken over exactly the window the average is, so the two
 * cannot disagree about what they describe. A bar that did not trade repeats the
 * last traded price, and before any trade the bar's typical price stands in.
 *
 * The first `minBars` bars carry the line and no bands. A window of two bars a few
 * cents apart has a sigma of a few cents, and bands that narrow read as price
 * being three deviations out on the second bar of every anchor.
 *
 * `vwap` is `anchoredVwap` exactly; it is recomputed here rather than taken from
 * there so one walk fills all of it.
 */
export function anchoredVwapBands(series, from, mults = DEFAULT_BANDS, minBars = MIN_BAND_BARS) {
  const n = series.n
  const vwap = blank(n)
  const upper = mults.map(() => blank(n))
  const lower = mults.map(() => blank(n))
  const start = Math.max(0, Math.min(from, n - 1))
  let vol = 0
  let turn = 0
  let sumSq = 0
  let lastPrice = NaN
  for (let i = start; i < n; i++) {
    const v = series.volume[i]
    if (v > 0) lastPrice = series.turnover[i] / v
    const price = isFinite(lastPrice)
      ? lastPrice
      : (series.high?.[i] + series.low?.[i] + series.close?.[i]) / 3
    vol += v
    turn += series.turnover[i]
    if (isFinite(price)) sumSq += v * price * price
    if (!(vol > 0)) continue
    vwap[i] = turn / vol
    if (i - start + 1 < minBars) continue
    // Clipped for the floating point case only: E[x^2] - E[x]^2 can land a hair
    // below zero when every observation in the window is the same price.
    const sigma = Math.sqrt(Math.max(0, sumSq / vol - vwap[i] * vwap[i]))
    for (let b = 0; b < mults.length; b++) {
      upper[b][i] = vwap[i] + mults[b] * sigma
      lower[b][i] = vwap[i] - mults[b] * sigma
    }
  }
  return { vwap, upper, lower, mults }
}

/**
 * Donchian channel: the highest high and lowest low of the last `period` bars.
 *
 * Nothing is averaged and nothing is recursive, these are two extremes and the
 * midpoint between them, so the only way the line can be wrong is if the high was.
 * That makes it the most literal indicator on the list: it is not describing price, it
 * is quoting it.
 *
 * The window includes the current bar, which is the usual reading and means the upper
 * band touches price on the bar that makes a new high rather than the one after it.
 */
export function donchian(high, low, n, period = 20) {
  const up = blank(n)
  const lo = blank(n)
  const mid = blank(n)
  if (period < 1 || n < period) return { up, lo, mid }
  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity
    let ll = Infinity
    for (let k = i - period + 1; k <= i; k++) {
      if (high[k] > hi) hi = high[k]
      if (low[k] < ll) ll = low[k]
    }
    up[i] = hi
    lo[i] = ll
    mid[i] = (hi + ll) / 2
  }
  return { up, lo, mid }
}

/**
 * Keltner channels: an EMA with an ATR either side.
 *
 * The ATR flavour rather than Keltner's original mean deviation, because the ATR
 * one is what every platform now means by the name.
 */
export function keltner(high, low, close, n, period = 20, mult = 2, atrPeriod = 10) {
  const mid = ema(close, n, period)
  const a = atr(high, low, close, n, atrPeriod)
  const up = blank(n)
  const lo = blank(n)
  for (let i = 0; i < n; i++) {
    if (!isFinite(mid[i]) || !isFinite(a[i])) continue
    up[i] = mid[i] + mult * a[i]
    lo[i] = mid[i] - mult * a[i]
  }
  return { mid, up, lo }
}

/**
 * Supertrend: an ATR band that only ever tightens towards price, and flips when
 * price closes through it.
 *
 * The ratchet is the whole indicator, and it is where an implementation usually
 * goes wrong. A band that simply followed the ATR would cross price constantly.
 * The rule: the upper band may only come down while price is below the previous
 * upper, the lower may only go up while price is above the previous lower, and
 * each resets the moment that stops being true. `dir` is 1 in an uptrend and -1
 * in a downtrend; `line` is whichever band is currently the stop.
 */
export function superTrend(high, low, close, n, period = 10, mult = 3) {
  const line = blank(n)
  const dir = blank(n)
  const a = atr(high, low, close, n, period)

  let upper = NaN
  let lower = NaN
  let trend = 1

  for (let i = 0; i < n; i++) {
    if (!isFinite(a[i])) continue
    const mid = (high[i] + low[i]) / 2
    const rawUp = mid + mult * a[i]
    const rawLo = mid - mult * a[i]

    if (!isFinite(upper)) {
      upper = rawUp
      lower = rawLo
      trend = close[i] >= mid ? 1 : -1
    } else {
      upper = rawUp < upper || close[i - 1] > upper ? rawUp : upper
      lower = rawLo > lower || close[i - 1] < lower ? rawLo : lower
      if (close[i] > upper) trend = 1
      else if (close[i] < lower) trend = -1
    }

    dir[i] = trend
    line[i] = trend === 1 ? lower : upper
  }
  return { line, dir }
}

/**
 * Ichimoku Kinko Hyo: four midpoints and a shifted close.
 *
 * Every line is the midpoint of a highest high and a lowest low, which makes
 * this the Donchian midline four times over, and as exact as the bars are. The
 * part that has to be got right is where each line is drawn, and that is
 * TradingView's `displacement - 1`, not `displacement`: with the default 26 the
 * leading spans sit 25 bars to the right of the bar that computed them, and the
 * lagging span 25 bars to the left.
 *
 * So the leading spans come back one displacement longer than the series,
 * indexed by the bar they are drawn at: `spanA[i]` is what the chart shows at
 * bar `i`, and for `i >= n` that is a bar that has not happened yet. `lag[i]`
 * is the close from `shift` bars later, so its last `shift` bars are blank.
 */
export function ichimoku(high, low, close, n, conv = 9, base = 26, span = 52, disp = 26) {
  const shift = Math.max(0, disp - 1)
  const tenkan = donchian(high, low, n, conv).mid
  const kijun = donchian(high, low, n, base).mid
  const slow = donchian(high, low, n, span).mid
  const spanA = blank(n + shift)
  const spanB = blank(n + shift)
  for (let i = 0; i < n; i++) {
    if (isFinite(tenkan[i]) && isFinite(kijun[i])) spanA[i + shift] = (tenkan[i] + kijun[i]) / 2
    if (isFinite(slow[i])) spanB[i + shift] = slow[i]
  }
  const lag = blank(n)
  for (let i = 0; i + shift < n; i++) lag[i] = close[i + shift]
  return { tenkan, kijun, spanA, spanB, lag, shift }
}

/**
 * Floor pivots, TradingView's "Traditional" set, from one finished period's
 * high, low and close.
 *
 * Written as TradingView writes them rather than in any of the equivalent
 * forms, so each level can be read against their support page line by line.
 * Only three either side: R4, R5 and their supports are so far from price on
 * any ordinary day that they would only ever be pills pinned to an edge.
 *
 * @returns {{p: number, r1: number, r2: number, r3: number,
 *            s1: number, s2: number, s3: number} | null}
 */
export function pivots(bar) {
  if (!bar) return null
  const { high: h, low: l, close: c } = bar
  if (!(h > 0) || !(l > 0) || !(c > 0) || l > h) return null
  const p = (h + l + c) / 3
  return {
    p,
    r1: p * 2 - l,
    s1: p * 2 - h,
    r2: p + (h - l),
    s2: p - (h - l),
    r3: p * 2 + (h - 2 * l),
    s3: p * 2 - (2 * h - l),
  }
}

// Indicators read off volume and flow: what traded, and which way. See
// lib/indicators.js.

import { blank, sma, ema } from './core.js'

/**
 * On-balance volume: a running total of each bar's volume, signed by whether the bar
 * closed up or down.
 *
 * This is as close to a cumulative delta as this data honestly gets, and the difference
 * matters. A real CVD signs each *trade* by which side crossed the spread, which needs
 * the aggressor flag we do not carry. OBV signs each *bar* by its direction, which is a
 * different and weaker claim, and it is exactly computable, which the other is not.
 * Drawing this and calling it delta would be the one dishonest thing on the chart.
 *
 * Starts at zero on the first bar, so the level means nothing and only the slope does.
 */
export function obv(close, volume, n) {
  const out = blank(n)
  if (!n) return out
  let sum = 0
  out[0] = 0
  for (let i = 1; i < n; i++) {
    if (close[i] > close[i - 1]) sum += volume[i]
    else if (close[i] < close[i - 1]) sum -= volume[i]
    out[i] = sum
  }
  return out
}

/**
 * Money flow index: an RSI computed on typical price times volume instead of on price.
 *
 * The typical price is (h + l + c) / 3, and here that is the definition: the MFI is
 * specified in terms of it.
 *
 * A window with no down-flow at all gives 100, the limit of the formula.
 */
export function mfi(high, low, close, volume, n, period = 14) {
  const out = blank(n)
  if (period < 1 || n <= period) return out
  const tp = new Float64Array(n)
  for (let i = 0; i < n; i++) tp[i] = (high[i] + low[i] + close[i]) / 3

  for (let i = period; i < n; i++) {
    let pos = 0
    let neg = 0
    for (let k = i - period + 1; k <= i; k++) {
      const flow = tp[k] * volume[k]
      if (tp[k] > tp[k - 1]) pos += flow
      else if (tp[k] < tp[k - 1]) neg += flow
    }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg)
  }
  return out
}

/**
 * Chaikin money flow: where in its range each bar closed, weighted by that bar's volume,
 * summed over the window and divided by the volume in it.
 *
 * Runs -1 to +1. A bar with no range contributes nothing rather than dividing by zero,
 * a doji says nothing about whether buyers or sellers had it.
 */
export function cmf(high, low, close, volume, n, period = 20) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  const mfv = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const range = high[i] - low[i]
    mfv[i] = range > 0 ? (((close[i] - low[i]) - (high[i] - close[i])) / range) * volume[i] : 0
  }
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += mfv[i]
    den += volume[i]
    if (i >= period) {
      num -= mfv[i - period]
      den -= volume[i - period]
    }
    if (i >= period - 1 && den > 0) out[i] = num / den
  }
  return out
}

/**
 * Accumulation/distribution: each bar's volume signed by where the close sat in
 * that bar's own range, accumulated.
 *
 * A bar with no range contributes nothing rather than dividing by zero. That is
 * the convention everywhere and the only defensible reading: a bar that did not
 * move says nothing about who was pressing.
 */
export function accDist(high, low, close, volume, n) {
  const out = blank(n)
  let acc = 0
  for (let i = 0; i < n; i++) {
    const range = high[i] - low[i]
    if (range > 0) {
      acc += (((close[i] - low[i]) - (high[i] - close[i])) / range) * volume[i]
    }
    out[i] = acc
  }
  return out
}

/** Price volume trend: volume weighted by the bar's percent change, accumulated. */
export function pvt(close, volume, n) {
  const out = blank(n)
  if (!n) return out
  let acc = 0
  out[0] = 0
  for (let i = 1; i < n; i++) {
    if (close[i - 1] !== 0) acc += volume[i] * ((close[i] - close[i - 1]) / close[i - 1])
    out[i] = acc
  }
  return out
}

/**
 * Ease of movement: how far the middle of the bar travelled per unit of volume,
 * smoothed. Scaled by a million, as everyone scales it, so the reading is a
 * number rather than a string of zeros.
 */
export function easeOfMovement(high, low, volume, n, period = 14) {
  const raw = blank(n)
  for (let i = 1; i < n; i++) {
    const range = high[i] - low[i]
    if (!(range > 0) || !(volume[i] > 0)) {
      raw[i] = 0
      continue
    }
    const move = (high[i] + low[i]) / 2 - (high[i - 1] + low[i - 1]) / 2
    raw[i] = move / (volume[i] / 1e6 / range)
  }
  return sma(raw, n, period)
}

/** Volume oscillator: the gap between two volume EMAs, in percent of the slower. */
export function volumeOsc(volume, n, fast = 5, slow = 10) {
  const f = ema(volume, n, fast)
  const s = ema(volume, n, slow)
  const out = blank(n)
  for (let i = 0; i < n; i++) {
    if (!isFinite(f[i]) || !isFinite(s[i]) || s[i] === 0) continue
    out[i] = 100 * ((f[i] - s[i]) / s[i])
  }
  return out
}

/**
 * Relative volume: each bar's volume over the average of the `period` bars
 * before it. 1 is an ordinary bar, 2 twice the usual, 0.5 half.
 *
 * Against the bars before it and not a window that includes it, so a spike is
 * measured against what was normal until then rather than diluting its own
 * yardstick: a bar of ten times the usual reads 10, not about 6.7 on a twenty
 * bar window that counts it.
 *
 * This is the bar-by-bar form. TradingView's "Relative Volume at Time" compares
 * a session's volume so far with the same hour on earlier days, which needs days
 * of history at the chart's bar size and is not this. The forming bar reads low
 * until it has traded its share: half a minute into a one-minute bar is half of
 * that bar's volume.
 */
export function relativeVolume(volume, n, period = 20) {
  const out = blank(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    if (i >= period) {
      const avg = sum / period
      if (avg > 0) out[i] = volume[i] / avg
      sum -= volume[i - period]
    }
    sum += volume[i]
  }
  return out
}

/** Elder's force index: the bar's move times its volume, EMA-smoothed. */
export function forceIndex(close, volume, n, period = 13) {
  const raw = blank(n)
  for (let i = 1; i < n; i++) raw[i] = (close[i] - close[i - 1]) * volume[i]
  return ema(raw, n, period)
}

/**
 * The funding rate settled by each bar's close, in percent.
 *
 * A step: from the bar a settlement lands in, every bar reads that rate until
 * the next one. A bar before the first settlement it was given reads nothing,
 * because the rate in force then is one this history does not hold.
 *
 * `closeAt(i)` is when bar `i` closes. A settlement stamped exactly on a bar's
 * close belongs to the next bar, which is the one that opens at that moment.
 *
 * @param {{t: number, r: number}[]} events settled rates, oldest first
 */
export function settledFunding(events, n, closeAt) {
  const out = blank(n)
  if (!Array.isArray(events) || !events.length) return out
  let k = -1
  for (let i = 0; i < n; i++) {
    const close = closeAt(i)
    while (k + 1 < events.length && events[k + 1].t < close) k++
    if (k >= 0 && isFinite(events[k].r)) out[i] = events[k].r * 100
  }
  return out
}

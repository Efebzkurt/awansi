// The averages every other indicator here is built from, and the true range
// the volatility ones smooth. See lib/indicators.js for the three rules each
// function keeps: NaN until warm, seeds stated, TradingView's convention.

/** A Float64Array of `n` NaNs, the "no value yet" state every function starts from. */
export function blank(n) {
  const a = new Float64Array(n)
  a.fill(NaN)
  return a
}

/**
 * Simple moving average.
 * First value lands on index `period - 1`, the first bar with a full window.
 *
 * Summed incrementally, which is what makes it one pass rather than n x period. The
 * running sum is re-floated from scratch nowhere, so on a very long series the last
 * values carry the accumulated rounding of every add and subtract before them; at
 * 64-bit precision over a few thousand bars that is far below a tick.
 */
export function sma(src, n, period) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  // Where the numbers start. An indicator's output is the input of the next one,
  // a stochastic of an RSI, an average of a force index, and those begin
  // with NaNs by design. A running sum that swallowed one would be NaN from
  // there to the end of the series, which is how a correct formula draws
  // nothing at all.
  const from = firstFinite(src, n)
  if (from < 0 || n - from < period) return out
  let sum = 0
  for (let i = from; i < n; i++) {
    sum += src[i]
    if (i >= from + period) sum -= src[i - period]
    if (i >= from + period - 1) out[i] = sum / period
  }
  return out
}

/** The first bar of a series that is a number, or -1 if there is none. */
export function firstFinite(src, n) {
  for (let i = 0; i < n; i++) if (isFinite(src[i])) return i
  return -1
}

/**
 * Exponential moving average, alpha = 2 / (period + 1).
 *
 * Seeded with the simple average of the first `period` values, so the first value is at
 * index `period - 1`, the same seed `ta.ema` uses. Seeding with the first close
 * instead is the other common choice and it is wrong here for a reason that matters:
 * that seed's weight decays over hundreds of bars, so two charts that disagree only
 * about the seed still disagree about the level a week later.
 */
export function ema(src, n, period) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  // Seeded from the first full window of real numbers, for the reason sma
  // above skips them: these are chained, and a seed with a NaN in it is a
  // series of them.
  const from = firstFinite(src, n)
  if (from < 0 || n - from < period) return out
  const k = 2 / (period + 1)
  let sum = 0
  for (let i = from; i < from + period; i++) sum += src[i]
  out[from + period - 1] = sum / period
  for (let i = from + period; i < n; i++) out[i] = src[i] * k + out[i - 1] * (1 - k)
  return out
}

/** Dispatch for the moving-average overlays, so the type is data rather than a branch. */
// Every average one of the three slots can be. Declared in the order the picker
// offers them, fastest-reacting last, because that is the order somebody tries
// them in when a line is not doing what they wanted.
export const MA_KINDS = {
  ema: 'ema', sma: 'sma', wma: 'wma', vwma: 'vwma',
  rma: 'rma', hma: 'hma', dema: 'dema', tema: 'tema', lsma: 'lsma',
}

export function movingAverage(kind, src, n, period, volume) {
  switch (kind) {
    case 'sma': return sma(src, n, period)
    case 'wma': return wma(src, n, period)
    case 'vwma': return vwma(src, volume, n, period)
    case 'rma': return rma(src, n, period)
    case 'hma': return hma(src, n, period)
    case 'dema': return dema(src, n, period)
    case 'tema': return tema(src, n, period)
    case 'lsma': return lsma(src, n, period)
    default: return ema(src, n, period)
  }
}

/**
 * Volume-weighted moving average: each close counted in proportion to what traded on
 * its bar. Exact, because the volume is the exchange's own.
 *
 * A window with no volume at all has no weighted average to give and stays NaN rather
 * than falling back to the unweighted mean, which would be a different indicator
 * quietly standing in for this one.
 */
export function vwma(close, volume, n, period = 20) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += close[i] * volume[i]
    den += volume[i]
    if (i >= period) {
      num -= close[i - period] * volume[i - period]
      den -= volume[i - period]
    }
    if (i >= period - 1 && den > 0) out[i] = num / den
  }
  return out
}

// A simple mean that skips the NaNs at the start of its input rather than being poisoned
// by them. Used where one indicator is the average of another: the first `period - 1`
// values of the inner one do not exist, and a plain running sum would carry their NaN
// forward through the whole series.
export function smaSkipNaN(src, n, period) {
  const out = blank(n)
  if (period < 1) return out
  for (let i = 0; i < n; i++) {
    let sum = 0
    let have = 0
    for (let k = i - period + 1; k <= i; k++) {
      if (k < 0 || !isFinite(src[k])) continue
      sum += src[k]
      have++
    }
    if (have === period) out[i] = sum / period
  }
  return out
}

/**
 * Weighted moving average: weight `period` on the newest bar down to 1 on the
 * oldest. First value at index `period - 1`.
 */
export function wma(src, n, period) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  const denom = (period * (period + 1)) / 2
  for (let i = period - 1; i < n; i++) {
    let acc = 0
    for (let k = 0; k < period; k++) acc += src[i - k] * (period - k)
    out[i] = acc / denom
  }
  return out
}

/**
 * Wilder's smoothing, also called RMA or SMMA: an EMA with alpha = 1/period.
 *
 * Seeded with the simple average of the first `period` values, which is Wilder's
 * own seed and the one every platform uses. Not interchangeable with an EMA of
 * the same period, it behaves like an EMA of 2n-1, and mixing the two up is
 * the usual reason an RSI or an ATR disagrees with another chart.
 */
export function rma(src, n, period) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  let seed = 0
  for (let i = 0; i < period; i++) seed += src[i]
  out[period - 1] = seed / period
  for (let i = period; i < n; i++) {
    out[i] = (out[i - 1] * (period - 1) + src[i]) / period
  }
  return out
}

/**
 * Hull moving average: WMA(2 x WMA(n/2) - WMA(n), sqrt(n)).
 *
 * The halves are rounded the way Hull specifies, floor of the half period,
 * floor of the square root, so the line matches the one everybody else draws.
 * The outer average starts only where its own input is complete, or the NaNs at
 * the front would be summed as though they were numbers.
 */
export function hma(src, n, period) {
  const out = blank(n)
  if (period < 2 || n < period) return out
  const half = Math.max(1, Math.floor(period / 2))
  const root = Math.max(1, Math.floor(Math.sqrt(period)))

  const fast = wma(src, n, half)
  const slow = wma(src, n, period)
  const raw = blank(n)
  for (let i = 0; i < n; i++) {
    if (isFinite(fast[i]) && isFinite(slow[i])) raw[i] = 2 * fast[i] - slow[i]
  }

  const start = period - 1
  const rooted = blank(n)
  const denom = (root * (root + 1)) / 2
  for (let i = start + root - 1; i < n; i++) {
    let acc = 0
    for (let k = 0; k < root; k++) acc += raw[i - k] * (root - k)
    rooted[i] = acc / denom
  }
  for (let i = 0; i < n; i++) out[i] = rooted[i]
  return out
}

/** Double EMA: 2 x EMA - EMA(EMA). Less lag than an EMA, more overshoot. */
export function dema(src, n, period) {
  const out = blank(n)
  const e1 = ema(src, n, period)
  const e2 = ema(e1, n, period)
  for (let i = 0; i < n; i++) {
    if (isFinite(e1[i]) && isFinite(e2[i])) out[i] = 2 * e1[i] - e2[i]
  }
  return out
}

/** Triple EMA: 3 x EMA - 3 x EMA(EMA) + EMA(EMA(EMA)). */
export function tema(src, n, period) {
  const out = blank(n)
  const e1 = ema(src, n, period)
  const e2 = ema(e1, n, period)
  const e3 = ema(e2, n, period)
  for (let i = 0; i < n; i++) {
    if (isFinite(e1[i]) && isFinite(e2[i]) && isFinite(e3[i])) {
      out[i] = 3 * e1[i] - 3 * e2[i] + e3[i]
    }
  }
  return out
}

/**
 * True range: the widest of this bar's range, its high against the previous
 * close, and its low against it. The first bar has no previous close and is its
 * own range.
 */
export function trueRange(high, low, close, n) {
  const out = blank(n)
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      out[i] = high[i] - low[i]
      continue
    }
    out[i] = Math.max(
      high[i] - low[i],
      Math.abs(high[i] - close[i - 1]),
      Math.abs(low[i] - close[i - 1]),
    )
  }
  return out
}

/** Average true range, Wilder-smoothed. See rma for why this is not an EMA. */
export function atr(high, low, close, n, period = 14) {
  return rma(trueRange(high, low, close, n), n, period)
}

/**
 * Rolling standard deviation, population rather than sample.
 *
 * The same one Bollinger uses here, and the reason is compatibility rather than
 * statistics: every platform's bands are drawn from the population figure, so a
 * sample deviation would put our bands somewhere nobody else's are.
 */
export function stdev(src, n, period = 20) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  const mean = sma(src, n, period)
  for (let i = period - 1; i < n; i++) {
    let acc = 0
    for (let k = 0; k < period; k++) {
      const d = src[i - k] - mean[i]
      acc += d * d
    }
    out[i] = Math.sqrt(acc / period)
  }
  return out
}

/**
 * Least squares moving average: the end point of the straight line fitted
 * through the last `period` values.
 *
 * `ta.linreg(src, period, 0)`: x runs 0 to period - 1 from oldest to newest,
 * and the value is the fitted line at the newest x. First value at index
 * `period - 1`. A period of 1 fits a line through one point, which has no
 * slope, so the shortest this draws is 2.
 */
export function lsma(src, n, period) {
  const out = blank(n)
  if (period < 2 || n < period) return out
  const sx = (period * (period - 1)) / 2
  const sxx = ((period - 1) * period * (2 * period - 1)) / 6
  const den = period * sxx - sx * sx
  for (let i = period - 1; i < n; i++) {
    let sy = 0
    let sxy = 0
    for (let x = 0; x < period; x++) {
      const y = src[i - period + 1 + x]
      sy += y
      sxy += x * y
    }
    const slope = (period * sxy - sx * sy) / den
    const intercept = (sy - slope * sx) / period
    out[i] = intercept + slope * (period - 1)
  }
  return out
}

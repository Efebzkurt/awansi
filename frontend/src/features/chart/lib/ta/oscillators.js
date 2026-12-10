// Indicators drawn in a pane of their own under the price: momentum, trend
// strength and range position. See lib/indicators.js.
//
// Some of these are recursive and some are window arithmetic only. Where one is
// recursive its seed is written down at the function; where the TradingView
// built-in has a detail that changes a reading, a window one bar longer than its
// name, a tie broken one way, that is written down at the function too.

import { blank, sma, ema, smaSkipNaN, rma, trueRange } from './core.js'

/**
 * Wilder's RSI.
 *
 * Wilder smoothing (alpha = 1/period), not a simple mean of the last `period` changes.
 * The two are different indicators that happen to be close, and every platform's RSI is
 * this one, so a 30 here has to be a 30 on the chart the other side of the trade is
 * looking at. Same RMA the ATR uses; see `atr.js`.
 *
 * Seeded with the mean of the first `period` changes, so the first value is at index
 * `period`: one bar later than an SMA of the same length, because the first bar has no
 * change to its predecessor.
 *
 * All-up windows give an average loss of zero. RSI is 100 there, the limit of the
 * formula, not a special case papered over.
 */
export function rsi(close, n, period = 14) {
  const out = blank(n)
  if (period < 1 || n <= period) return out

  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const d = close[i] - close[i - 1]
    if (d >= 0) gain += d
    else loss -= d
  }
  gain /= period
  loss /= period
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)

  for (let i = period + 1; i < n; i++) {
    const d = close[i] - close[i - 1]
    gain = (gain * (period - 1) + (d > 0 ? d : 0)) / period
    loss = (loss * (period - 1) + (d < 0 ? -d : 0)) / period
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
  }
  return out
}

/**
 * MACD: the gap between a fast and a slow EMA, and an EMA of that gap.
 *
 * Recursive three times over, so it inherits every seed decision `ema` makes, and that
 * is the whole of what makes two platforms' MACD disagree. Both averages are seeded from
 * a simple mean of their first `period` closes, and the signal line is seeded the same
 * way from the first values the MACD line actually has. The first signal value therefore
 * lands at `slow + signal - 2`, and everything before it is NaN rather than a line drawn
 * from a half-warmed average.
 */
export function macd(close, n, fast = 12, slow = 26, signal = 9) {
  const line = blank(n)
  const sig = blank(n)
  const hist = blank(n)
  if (n < slow) return { line, sig, hist }

  const f = ema(close, n, fast)
  const sl = ema(close, n, slow)
  for (let i = 0; i < n; i++) {
    if (isFinite(f[i]) && isFinite(sl[i])) line[i] = f[i] - sl[i]
  }

  // The signal line is an EMA of the MACD line, which starts partway along. Seeding it
  // from the first values that exist, rather than from index 0, where there are none,
  // is what keeps it the same line everyone else draws.
  const from = slow - 1
  const len = n - from
  if (len >= signal) {
    const sub = new Float64Array(len)
    for (let i = 0; i < len; i++) sub[i] = line[from + i]
    const e = ema(sub, len, signal)
    for (let i = 0; i < len; i++) {
      if (isFinite(e[i])) {
        sig[from + i] = e[i]
        hist[from + i] = line[from + i] - e[i]
      }
    }
  }
  return { line, sig, hist }
}

/**
 * Stochastic %K and %D: where the close sits in the last `period` bars' range.
 *
 * Extremes and a mean, no recursion. A window whose high equals its low has no range to
 * sit in; that reads 50 here, the middle, rather than dividing by zero, because a
 * flat window is not an extreme in either direction.
 *
 * %K is the raw position smoothed by `smooth` (the "slow" stochastic, which is what
 * people mean when they say stochastic), and %D is a simple mean of %K.
 */
export function stochastic(high, low, close, n, period = 14, smooth = 3, dPeriod = 3) {
  const rawK = blank(n)
  if (period >= 1 && n >= period) {
    for (let i = period - 1; i < n; i++) {
      let hi = -Infinity
      let ll = Infinity
      for (let k = i - period + 1; k <= i; k++) {
        if (high[k] > hi) hi = high[k]
        if (low[k] < ll) ll = low[k]
      }
      rawK[i] = hi === ll ? 50 : ((close[i] - ll) / (hi - ll)) * 100
    }
  }
  const k = smooth > 1 ? smaSkipNaN(rawK, n, smooth) : rawK
  const d = smaSkipNaN(k, n, dPeriod)
  return { k, d }
}

/**
 * Williams %R: the same range position as the stochastic, measured from the top and
 * running 0 down to -100. Its own function rather than derived from %K, because it is
 * unsmoothed and the stochastic above is not.
 */
export function williamsR(high, low, close, n, period = 14) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity
    let ll = Infinity
    for (let k = i - period + 1; k <= i; k++) {
      if (high[k] > hi) hi = high[k]
      if (low[k] < ll) ll = low[k]
    }
    out[i] = hi === ll ? -50 : ((hi - close[i]) / (hi - ll)) * -100
  }
  return out
}

/** Rate of change, as a percentage of the close `period` bars ago. */
export function roc(close, n, period = 9) {
  const out = blank(n)
  for (let i = period; i < n; i++) {
    const base = close[i - period]
    if (base) out[i] = ((close[i] - base) / base) * 100
  }
  return out
}

/**
 * Directional movement: +DI, -DI, and the ADX that measures how much they
 * disagree.
 *
 * Wilder's, with his smoothing throughout. The ADX is an RMA of the DX, and the
 * DX only exists once the two lines do, so the ADX needs about 2 x period bars
 * before it says anything, which is why it starts later than the lines it is
 * drawn beside rather than at the same bar.
 */
export function dmi(high, low, close, n, period = 14) {
  const plusDM = new Float64Array(n)
  const minusDM = new Float64Array(n)
  for (let i = 1; i < n; i++) {
    const up = high[i] - high[i - 1]
    const down = low[i - 1] - low[i]
    plusDM[i] = up > down && up > 0 ? up : 0
    minusDM[i] = down > up && down > 0 ? down : 0
  }
  const tr = trueRange(high, low, close, n)

  const trN = rma(tr, n, period)
  const plusN = rma(plusDM, n, period)
  const minusN = rma(minusDM, n, period)

  const plusDI = blank(n)
  const minusDI = blank(n)
  const dx = blank(n)
  for (let i = 0; i < n; i++) {
    if (!isFinite(trN[i]) || trN[i] === 0) continue
    plusDI[i] = 100 * (plusN[i] / trN[i])
    minusDI[i] = 100 * (minusN[i] / trN[i])
    const sum = plusDI[i] + minusDI[i]
    if (sum > 0) dx[i] = 100 * (Math.abs(plusDI[i] - minusDI[i]) / sum)
  }

  const adx = blank(n)
  let seeded = false
  let seen = 0
  let seed = 0
  for (let i = 0; i < n; i++) {
    if (!isFinite(dx[i])) continue
    if (!seeded) {
      seed += dx[i]
      seen++
      if (seen === period) {
        adx[i] = seed / period
        seeded = true
      }
      continue
    }
    adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period
  }
  return { plusDI, minusDI, adx }
}

/**
 * Commodity channel index: how far the typical price is from its own average,
 * in units of its mean absolute deviation, scaled by Lambert's 0.015.
 *
 * Mean *absolute* deviation, not standard deviation. They are different numbers
 * and swapping them changes every reading on the pane.
 */
export function cci(high, low, close, n, period = 20) {
  const out = blank(n)
  if (period < 1 || n < period) return out
  const tp = new Float64Array(n)
  for (let i = 0; i < n; i++) tp[i] = (high[i] + low[i] + close[i]) / 3
  const mean = sma(tp, n, period)
  for (let i = period - 1; i < n; i++) {
    let dev = 0
    for (let k = 0; k < period; k++) dev += Math.abs(tp[i - k] - mean[i])
    const mad = dev / period
    out[i] = mad === 0 ? 0 : (tp[i] - mean[i]) / (0.015 * mad)
  }
  return out
}

/**
 * Stochastic RSI: the stochastic of the RSI rather than of price, with the same
 * two smoothings the ordinary stochastic has.
 *
 * The window has to be full of RSI values, not of bars: the RSI itself is NaN
 * until it is warmed, and a stochastic taken over a window holding one real
 * value would read 0 or 100 with total confidence.
 */
export function stochRsi(close, n, rsiPeriod = 14, period = 14, smooth = 3, dPeriod = 3) {
  const r = rsi(close, n, rsiPeriod)
  const raw = blank(n)
  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity
    let lo = Infinity
    let full = true
    for (let k = 0; k < period; k++) {
      const v = r[i - k]
      if (!isFinite(v)) {
        full = false
        break
      }
      if (v > hi) hi = v
      if (v < lo) lo = v
    }
    if (!full) continue
    raw[i] = hi === lo ? 0 : (100 * (r[i] - lo)) / (hi - lo)
  }
  const k = sma(raw, n, smooth)
  const d = sma(k, n, dPeriod)
  return { k, d }
}

/** Awesome oscillator: SMA(hl2, 5) minus SMA(hl2, 34). */
export function awesome(high, low, n, fast = 5, slow = 34) {
  const hl2 = new Float64Array(n)
  for (let i = 0; i < n; i++) hl2[i] = (high[i] + low[i]) / 2
  const f = sma(hl2, n, fast)
  const s = sma(hl2, n, slow)
  const out = blank(n)
  for (let i = 0; i < n; i++) {
    if (isFinite(f[i]) && isFinite(s[i])) out[i] = f[i] - s[i]
  }
  return out
}

/** TRIX: the percent rate of change of a triple-smoothed EMA. */
export function trix(close, n, period = 18) {
  const e3 = ema(ema(ema(close, n, period), n, period), n, period)
  const out = blank(n)
  for (let i = 1; i < n; i++) {
    if (!isFinite(e3[i]) || !isFinite(e3[i - 1]) || e3[i - 1] === 0) continue
    out[i] = 100 * ((e3[i] - e3[i - 1]) / e3[i - 1])
  }
  return out
}

/** Momentum: this close against the close `period` bars back, in price. */
export function momentum(close, n, period = 10) {
  const out = blank(n)
  for (let i = period; i < n; i++) out[i] = close[i] - close[i - period]
  return out
}

/**
 * Vortex: two lines built from how far price travels against the other side of
 * the previous bar, each normalised by the true range over the window.
 */
export function vortex(high, low, close, n, period = 14) {
  const plus = blank(n)
  const minus = blank(n)
  if (period < 1 || n <= period) return { plus, minus }
  const tr = trueRange(high, low, close, n)

  const vmP = new Float64Array(n)
  const vmM = new Float64Array(n)
  for (let i = 1; i < n; i++) {
    vmP[i] = Math.abs(high[i] - low[i - 1])
    vmM[i] = Math.abs(low[i] - high[i - 1])
  }
  for (let i = period; i < n; i++) {
    let sp = 0
    let sm = 0
    let st = 0
    for (let k = 0; k < period; k++) {
      sp += vmP[i - k]
      sm += vmM[i - k]
      st += tr[i - k]
    }
    if (!(st > 0)) continue
    plus[i] = sp / st
    minus[i] = sm / st
  }
  return { plus, minus }
}

/**
 * Choppiness index: how much true range it took to cover the window's own range.
 *
 * High means the distance was walked sideways, low means it was walked once. The
 * log scaling is what makes 0 and 100 the ends rather than arbitrary numbers.
 */
export function choppiness(high, low, close, n, period = 14) {
  const out = blank(n)
  if (period < 2 || n < period) return out
  const tr = trueRange(high, low, close, n)
  const denom = Math.log10(period)
  for (let i = period - 1; i < n; i++) {
    let sum = 0
    let hi = -Infinity
    let lo = Infinity
    for (let k = 0; k < period; k++) {
      sum += tr[i - k]
      if (high[i - k] > hi) hi = high[i - k]
      if (low[i - k] < lo) lo = low[i - k]
    }
    const range = hi - lo
    if (!(range > 0) || !(sum > 0)) continue
    out[i] = (100 * Math.log10(sum / range)) / denom
  }
  return out
}

/**
 * Aroon: how long ago, within the window, the highest high and the lowest low
 * were printed, as a percentage where 100 is "this bar".
 *
 * Two details decide whether this agrees with TradingView bar for bar, and
 * both are theirs:
 *
 *   * The window is `period + 1` bars, the built-in's `highestbars(high,
 *     length + 1)`, so that "period bars ago" is still inside it and reads 0.
 *     First value at index `period`.
 *   * A tie goes to the oldest bar. TA-Lib breaks it the other way; on a
 *     venue with a tick size, equal highs are ordinary, and the TA-Lib rule
 *     would put this line somewhere TradingView's is not.
 */
export function aroon(high, low, n, period = 14) {
  const up = blank(n)
  const down = blank(n)
  if (period < 1 || n <= period) return { up, down }
  for (let i = period; i < n; i++) {
    let hiAt = i - period
    let loAt = i - period
    for (let j = i - period + 1; j <= i; j++) {
      if (high[j] > high[hiAt]) hiAt = j
      if (low[j] < low[loAt]) loAt = j
    }
    up[i] = (100 * (period - (i - hiAt))) / period
    down[i] = (100 * (period - (i - loAt))) / period
  }
  return { up, down }
}

/**
 * Williams' ultimate oscillator: buying pressure over true range, on three
 * windows, weighted 4, 2 and 1.
 *
 * Buying pressure is the close above the lower of this low and the previous
 * close; the range runs to the higher of this high and the previous close. The
 * first bar has no previous close and so no value of either, which puts the
 * first reading at index `slow`, not `slow - 1`.
 *
 * A window whose true range sums to nothing, a market that did not trade a
 * tick, has no pressure to measure, and draws a gap.
 */
export function ultimate(high, low, close, n, fast = 7, mid = 14, slow = 28) {
  const out = blank(n)
  const longest = Math.max(fast, mid, slow)
  if (fast < 1 || mid < 1 || slow < 1 || n <= longest) return out
  const bp = new Float64Array(n)
  const tr = new Float64Array(n)
  for (let i = 1; i < n; i++) {
    const lo = Math.min(low[i], close[i - 1])
    bp[i] = close[i] - lo
    tr[i] = Math.max(high[i], close[i - 1]) - lo
  }
  const avg = (i, p) => {
    let b = 0
    let t = 0
    for (let k = 0; k < p; k++) {
      b += bp[i - k]
      t += tr[i - k]
    }
    return t > 0 ? b / t : NaN
  }
  for (let i = longest; i < n; i++) {
    const v = (4 * avg(i, fast) + 2 * avg(i, mid) + avg(i, slow)) / 7
    if (isFinite(v)) out[i] = 100 * v
  }
  return out
}

/**
 * Chande momentum oscillator: the sum of up moves less the sum of down moves,
 * over the sum of both, on the last `period` bar-to-bar changes.
 *
 * Plain sums, not Wilder's smoothing, which is the whole difference from an
 * RSI. First value at index `period`, the first bar with `period` changes
 * behind it. A window with no movement at all is 0/0 and draws a gap.
 */
export function cmo(close, n, period = 9) {
  const out = blank(n)
  if (period < 1 || n <= period) return out
  for (let i = period; i < n; i++) {
    let up = 0
    let down = 0
    for (let k = 0; k < period; k++) {
      const d = close[i - k] - close[i - k - 1]
      if (d >= 0) up += d
      else down -= d
    }
    const sum = up + down
    if (sum > 0) out[i] = (100 * (up - down)) / sum
  }
  return out
}

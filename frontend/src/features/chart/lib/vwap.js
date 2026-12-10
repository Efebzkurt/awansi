// Session VWAP and its standard-deviation bands, for the chart.
//
// A port of `session_vwap` and `vwap_bands` from the Python research code this
// grew out of, and now the only copy of them: that Python is deleted, so what
// pins these numbers is test/indicators.check.mjs, which computes every one of
// them a second time from the definition rather than from the source next door.
//
// The identity everything rests on: VWAP over any window is
// `sum(turnover) / sum(volume)`, and both are plain sums, so aggregating 5m bars into
// 1h ones leaves the number unchanged. Turnover is exact on a bar folded from live
// trades and the typical price times volume on a bar from Hyperliquid's history,
// whose candles carry none; see the head of indicators.js.
//
// "Session" is UTC midnight. Crypto has no exchange session, so the boundary is a
// convention, but it is the convention every charting platform uses by default,
// which makes it the line other participants are looking at, and that is the only
// thing that gives a VWAP level any pull.

import { barTime, indexAtTime } from '../../market/series.ts'

export const SESSION_MS = 86400000

// Band multipliers, matching both DEFAULT_BANDS in the Python and the user's own
// TradingView VWAP study (bands 1, 2 and 3 enabled at 1x, 2x, 3x).
//
// The ordinals matter more than the numbers: band 1 is the ordinary range of the
// session, band 2 is stretched, band 3 is where a move has gone further than the
// session's own volume supports.
export const DEFAULT_BANDS = [1, 2, 3]

// Whether any band of a VWAP is drawn.
export function anyBand(v) {
  return DEFAULT_BANDS.some((_, b) => bandStyle(v, b).on)
}

// How thick a band is drawn by default. Thinner than a whole pixel: six of them
// cross the chart at once and at full weight they read as loudly as the level
// they are describing, which has it backwards. Sub-pixel means a lighter line
// on a 1x display and a genuinely narrower one at 2x; both are what is wanted.
export const BAND_WIDTH = 0.6

// How much heavier a band is drawn while its VWAP is selected. Less than the
// line's own two, so the level stays the loudest thing in the study, but enough
// that the whole study visibly answers the press rather than only its middle.
export const BAND_PICKED = 1

// Whether band `b` is drawn, and in what, for a VWAP's settings in the
// indicators. A setting saved before bands could be picked one at a time has
// neither array, and draws every band in the theme's band colours; one saved
// before they had a thickness draws them at BAND_WIDTH. The thickness is one
// for all three bands, set under them in the gear.
export function bandStyle(v, b, fallback) {
  return {
    on: v?.bandsShown?.[b] !== false,
    colour: v?.bandColours?.[b] || fallback,
    width: v?.bandWidth ?? BAND_WIDTH,
  }
}

// How many bars a session must hold before its dispersion is drawn at all.
//
// Not a statistical claim, it is a floor against a degenerate one. Measured on
// BTCUSDT 5m, the second bar of a UTC session has two observations a few cents apart,
// so sigma comes out at $0.54 while price sits $32 from the VWAP: a band 3 reading on
// a band fifty-four cents wide. Every session opened with a spurious maximally
// stretched print. The VWAP itself is still drawn from the first bar, an average
// price is meaningful from the first fill, and only the bands are withheld.
export const MIN_BAND_BARS = 5

// The first bar of the session bar `i` belongs to, clamped to the start of the
// series. This is what makes the windowed VWAP below exact rather than an
// approximation of the full-series one: the accumulation is causal and resets every
// session, so everything before this bar is not merely off-screen, it is genuinely
// not part of the sum.
//
// The time comes from `barTime` rather than from `t0 + i * step`, which is the whole
// of what a range series needs from this file. A range bar has no step, its length
// in time is whatever the market made it, so the arithmetic form read every bar as
// having happened at t0: one session that never ended, no reset at midnight, and a
// line that accumulated across however many days the chart was holding. The bar's
// own timestamp is the fact this was always reaching for.
export function sessionAnchor(bars, i, freqMs = SESSION_MS) {
  const opened = Math.floor(barTime(bars, i) / freqMs) * freqMs
  return firstBarAtOrAfter(bars, opened)
}

// The first bar that opened at or after `t`, clamped into the series.
//
// A division on a timed series and a search on a range one, for the same reason
// indexAtTime is: with no fixed step there is nothing to divide. indexAtTime lands on
// the bar covering `t`, which is the bar *before* a session open that falls inside a
// bar, so that case steps forward, a session's accumulation must not include the
// trade that happened before it began.
function firstBarAtOrAfter(bars, t) {
  if (!bars.times) {
    if (!bars.step) return 0
    return Math.max(0, Math.ceil((t - bars.t0) / bars.step))
  }
  if (bars.n === 0) return 0
  const i = indexAtTime(bars, t)
  return barTime(bars, i) >= t ? i : Math.min(bars.n - 1, i + 1)
}

// VWAP and its bands over the bars in [from, to], accumulated from each session open.
//
// Only that slice is returned, indexed from `from`, `vwap[i - result.from]`. The
// chart draws a few hundred bars and the series is seven hundred thousand, and this
// runs on every live frame, so computing the whole thing to throw almost all of it
// away cost 60 ms a frame and made the chart unusable.
//
// The walk back to the session open is what keeps this honest. It is bounded by one
// session, 288 bars at 5m, 6 at 4h, so the cost is set by what is on screen, and
// the numbers are identical to computing from bar zero rather than close to it.
//
// Mean and dispersion come from the *same* window by construction. The Python has a
// note on why that is not negotiable: a session VWAP paired with a variance that
// accumulated over the whole series produced bands five times too wide on real data,
// and the two windows disagreeing stops the subtraction from being a variance at all.
//
// A bar with no trades has no traded price of its own, so the running average stays
// where it was, the same carry-forward `bar_vwap` does with `.ffill()`.
export function sessionVwap(bars, from = 0, to = bars.n - 1, mults = DEFAULT_BANDS,
                            freqMs = SESSION_MS, minBars = MIN_BAND_BARS) {
  from = Math.max(0, Math.min(from, bars.n - 1))
  to = Math.max(from, Math.min(to, bars.n - 1))
  const n = to - from + 1
  const vwap = new Float64Array(n)
  const sigma = new Float64Array(n)
  const upper = mults.map(() => new Float64Array(n))
  const lower = mults.map(() => new Float64Array(n))

  let session = -1
  let turnover = 0
  let volume = 0
  let sumSq = 0
  let seen = 0
  let lastPrice = NaN
  // Carried across the walk-back and across sessions, matching the `.ffill()` the
  // Python applies to the whole series: a bar that did not trade reports the last
  // VWAP there was, not a hole and not a freshly invented number.
  let lastVwap = NaN

  // Start at the session open even when it is off the left edge, so a bar arrives on
  // screen with the accumulation it really has behind it. Panning must not move the
  // line.
  for (let i = sessionAnchor(bars, from, freqMs); i <= to; i++) {
    const s = Math.floor(barTime(bars, i) / freqMs)
    if (s !== session) {
      session = s
      turnover = 0
      volume = 0
      sumSq = 0
      seen = 0
      // A range series that begins after its session opened starts from what
      // the daemon added up before its first bar, so a small span draws the
      // day's VWAP and not the one since its oldest bar. See SessionLead.
      const lead = i === 0 && freqMs === SESSION_MS ? bars.lead : null
      if (lead && lead.day === s * freqMs && lead.v > 0) {
        turnover = lead.q
        volume = lead.v
        sumSq = lead.sq
        seen = lead.n
        lastVwap = turnover / volume
      }
    }
    seen++

    // The bar's own VWAP is the observation the dispersion is measured over: where
    // this bar's trade actually sat, not where its high and low happened to reach.
    const v = bars.volume[i]
    if (v > 0) lastPrice = bars.turnover[i] / v
    const price = isFinite(lastPrice)
      ? lastPrice
      : (bars.high[i] + bars.low[i] + bars.close[i]) / 3

    turnover += bars.turnover[i]
    volume += v
    sumSq += v * price * price
    if (volume > 0) lastVwap = turnover / volume

    // Bars before the left edge are walked for their contribution to the sums only;
    // nothing is stored for them.
    if (i < from) continue
    const j = i - from

    vwap[j] = lastVwap

    if (seen < minBars || !(volume > 0)) {
      sigma[j] = NaN
    } else {
      // Clipping guards the floating-point case only: E[x^2] - E[x]^2 can land a
      // hair below zero when every observation in the window is the same price.
      const variance = sumSq / volume - lastVwap * lastVwap
      sigma[j] = Math.sqrt(Math.max(0, variance))
    }

    for (let b = 0; b < mults.length; b++) {
      upper[b][j] = vwap[j] + mults[b] * sigma[j]
      lower[b][j] = vwap[j] - mults[b] * sigma[j]
    }
  }
  return { vwap, sigma, upper, lower, mults, from, to, n }
}

// Whether bar `i` opens a session, so the renderer can lift the pen there.
//
// Drawing straight through a reset is the one way to make session VWAP lie: the line
// would slope from yesterday's closing average down to today's first print, through
// prices at which the level never sat. A break says the accumulation started over.
export function isSessionStart(bars, i, freqMs = SESSION_MS) {
  if (i === 0) return true
  // Against the bar before rather than against this bar's time minus a step. The two
  // are the same number on a timed series, and only the first one exists on a range
  // series, whose bars are as long as the market made them.
  return Math.floor(barTime(bars, i) / freqMs) !== Math.floor(barTime(bars, i - 1) / freqMs)
}

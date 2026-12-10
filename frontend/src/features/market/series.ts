// A candle series the chart can draw, kept in step with the live feed.
//
// The shape is the one the canvas renderer already consumes: parallel
// Float64Arrays plus `t0` and `step`, indexed by bar number rather than by
// time. That indexing is what lets the chart pan into empty space to the right
// of the newest candle, and it is why a gap in the series is a problem to be
// repaired rather than drawn around.
//
// Two disciplines carry over from the version this replaces, both measured:
//
//   - The arrays are grown and mutated in place, never rebuilt per frame.
//     Copying six Float64Arrays at ten frames a second cost 33 MB and 10 ms
//     per frame.
//   - `turnover` is carried alongside `volume` rather than derived. Their ratio
//     is the price the bar actually traded at, which is what every VWAP on the
//     chart rests on; the (h+l+c)/3 proxy is a different line, about $17.81 out
//     on an average BTCUSDT bar.

export interface WireBar {
  t: number // open time, ms
  o: number
  h: number
  l: number
  c: number
  v: number // base volume
  q: number // quote turnover: sum of price * qty
  n: number // trade count
  partial: boolean
  /**
   * Range bars only: this bar's number within the series, from 1.
   *
   * A timed bar is placed by `t`, because its open time is derivable from any
   * timestamp inside it. A range bar's open is wherever the previous one
   * closed, so there is nothing to compute a slot from and this is the handle
   * instead. Absent on timed bars.
   */
  seq?: number
  /** Range bars only: the tape immediately before this bar is missing. */
  gap?: boolean
}

export interface Series {
  open: Float64Array
  high: Float64Array
  low: Float64Array
  close: Float64Array
  volume: Float64Array
  turnover: Float64Array
  turnoverExact: boolean
  n: number
  t0: number
  /**
   * Milliseconds per bar, and **zero on a range series**.
   *
   * Zero is the switch, not a missing value. Everything downstream that turns
   * a time into an x coordinate divides by this, which works only because a
   * timed series is a grid: bar `i` opens at `t0 + i * step`, so time and index
   * convert into each other with arithmetic. A range bar closes when price has
   * travelled far enough, so a quiet hour is one bar and a fast minute is
   * thirty, and no step exists that describes both. When this is zero, read
   * `times` instead.
   */
  step: number
  /**
   * Open time per bar, for a range series. Null on a timed one, where the time
   * is arithmetic rather than data.
   *
   * Grown in step with the other arrays, so `times[i]` is the open of the same
   * bar `close[i]` closed.
   */
  times: Float64Array | null
  /**
   * Range series only: the `seq` of the bar at index 0.
   *
   * Placing a bar is `seq - seqBase`, which is what makes placement
   * independent of arrival order, a forming update can reach the browser
   * after the close of the very bar it describes, and by sequence that lands
   * where it belongs instead of reopening a finished candle.
   */
  seqBase: number
  /** Range series only: which bars opened straight after a hole in the feed. */
  gaps: Set<number>
  symbol: string
  /** Index of the bar still forming, or null when every bar is closed. */
  formingIndex: number | null
  /**
   * Range series only: the UTC session so far before the first bar, as the
   * daemon added it up. A small span's fifteen hundred bars can begin hours
   * after midnight; the VWAP starts from this rather than from zero there.
   * See SessionSums in the daemon's candles package.
   */
  lead?: SessionLead | null
}

export interface SessionLead {
  day: number
  q: number
  v: number
  sq: number
  n: number
}

const GROW = 512

function emptyArrays(cap: number) {
  return {
    open: new Float64Array(cap),
    high: new Float64Array(cap),
    low: new Float64Array(cap),
    close: new Float64Array(cap),
    volume: new Float64Array(cap),
    turnover: new Float64Array(cap),
  }
}

/**
 * Build a series from the closed history the server returns.
 *
 * Bars are placed by their timestamp, not by their position in the response, so
 * a venue that omits an empty candle leaves a hole rather than shifting every
 * later bar half a step to the left.
 */
export function fromHistory(bars: WireBar[], stepMs: number, symbol: string): Series {
  if (!bars.length) {
    const a = emptyArrays(GROW)
    return {
      ...a, turnoverExact: true, n: 0, t0: 0, step: stepMs,
      times: null, seqBase: 0, gaps: new Set<number>(),
      symbol, formingIndex: null,
    }
  }

  const t0 = bars[0].t
  const span = Math.floor((bars[bars.length - 1].t - t0) / stepMs) + 1
  const cap = span + GROW
  const a = emptyArrays(cap)

  for (const b of bars) {
    const i = Math.round((b.t - t0) / stepMs)
    if (i < 0 || i >= cap) continue
    a.open[i] = b.o
    a.high[i] = b.h
    a.low[i] = b.l
    a.close[i] = b.c
    a.volume[i] = b.v
    a.turnover[i] = b.q
  }

  // Any bar the venue skipped is flat at the previous close rather than zero.
  // A zero would be drawn as a candle from 0 to 0 and would drag the price
  // scale down to include it.
  let last = bars[0].o
  for (let i = 0; i < span; i++) {
    if (a.close[i] === 0 && a.open[i] === 0) {
      a.open[i] = a.high[i] = a.low[i] = a.close[i] = last
    } else {
      last = a.close[i]
    }
  }

  return {
    ...a, turnoverExact: true, n: span, t0, step: stepMs,
    times: null, seqBase: 0, gaps: new Set<number>(),
    symbol, formingIndex: null,
  }
}

function grow(s: Series, need: number): Series {
  if (need <= s.open.length) return s
  const cap = need + GROW
  const next = emptyArrays(cap)
  next.open.set(s.open)
  next.high.set(s.high)
  next.low.set(s.low)
  next.close.set(s.close)
  next.volume.set(s.volume)
  next.turnover.set(s.turnover)
  return { ...s, ...next }
}

/**
 * Fold one bar from the feed into the series.
 *
 * Returns a new object each call so React sees a change, while the arrays
 * inside are the same ones, the identity changes, the 33 MB of copying does
 * not happen.
 */
export function applyBar(s: Series, bar: WireBar, final: boolean): Series {
  // A range series carries a time per bar instead of a step, and places bars by
  // sequence rather than by timestamp. Dispatched here so every caller folds a
  // bar the same way whichever kind of chart it is looking at.
  //
  // Keyed on `times` rather than on a zero step: a timed series whose step has
  // not arrived yet also has a zero step, and that one really should do nothing.
  if (s.times) return applyRangeBar(s, bar, final)
  if (!s.step) return s

  if (s.n === 0) {
    const next = grow({ ...s, t0: bar.t }, 1)
    return write(next, 0, bar, final)
  }

  const i = Math.round((bar.t - s.t0) / s.step)

  // A bar older than the series start. Only reachable if the server restarted
  // onto a different history; the chart refetches rather than prepending.
  if (i < 0) return s

  const next = grow(s, i + 1)
  return write(next, i, bar, final)
}

/**
 * How many bars a live candle would leave empty behind it, which `write` fills
 * flat at the last close. Zero for the next bar or the one forming, and for a
 * range series, which places bars by sequence and cannot skip one.
 */
export function barsSkipped(s: Series, bar: WireBar): number {
  if (s.times || !s.step || s.n === 0) return 0
  return Math.max(0, Math.round((bar.t - s.t0) / s.step) - s.n)
}

function write(s: Series, i: number, bar: WireBar, final: boolean): Series {
  // Fill any skipped bars flat at the last close, so index arithmetic stays
  // exact and the chart does not draw a candle at zero.
  if (i > s.n) {
    const last = s.n > 0 ? s.close[s.n - 1] : bar.o
    for (let k = s.n; k < i; k++) {
      s.open[k] = s.high[k] = s.low[k] = s.close[k] = last
      s.volume[k] = 0
      s.turnover[k] = 0
    }
  }

  if (bar.partial && !final && i < s.n) {
    // Only part of a candle the chart already holds whole. A feed the daemon
    // has just started publishes its forming bar from the trades it has seen
    // since it connected, before REST has seeded it: a second of the day,
    // flagged partial. Written over the candle fetched with the history, it
    // flattened today's bar to a line until the seeded one landed, the newest
    // candle blinking out and back, and only on a market nobody had open. So
    // it moves the close and can only widen the candle, never shrink it; the
    // seeded bar, which is not partial, is written whole when it comes.
    s.high[i] = Math.max(s.high[i], bar.h)
    s.low[i] = Math.min(s.low[i], bar.l)
    s.close[i] = bar.c
    s.volume[i] = Math.max(s.volume[i], bar.v)
    s.turnover[i] = Math.max(s.turnover[i], bar.q)
    return { ...s, formingIndex: i }
  }

  s.open[i] = bar.o
  s.high[i] = bar.h
  s.low[i] = bar.l
  s.close[i] = bar.c
  s.volume[i] = bar.v
  s.turnover[i] = bar.q

  const n = Math.max(s.n, i + 1)
  // A final bar only clears the forming marker if it is the bar that was
  // forming. The feed also republishes older candles once REST has settled what
  // they really were, and one of those arriving must not tell the chart that
  // the candle currently printing has finished.
  const forming = final ? (s.formingIndex === i ? null : s.formingIndex) : i
  return { ...s, n, formingIndex: forming }
}

/** Open time of bar `i`, which may be fractional. */
// How long a range bar has been taking lately, in milliseconds.
//
// Only a range series needs this, and only for the empty space to the right of
// the newest bar. A timed series has a step to extrapolate with; a range bar is
// as long as the market made it, so the average of the recent ones is the
// closest thing to a slot width there is, and something is needed, because a
// chart you can pan into is a chart you can draw in.
//
// Averaged over a window rather than read off the last gap: two range bars can
// be a second apart in a push and twenty minutes apart in a lull, and a slot
// width taken from whichever of those just happened would move everything out
// there each time a bar closed.
const SLOT_WINDOW = 30

function slotMS(s: Series): number {
  const times = s.times
  if (!times || s.n < 2) return 0
  const k = Math.min(SLOT_WINDOW, s.n - 1)
  const span = times[s.n - 1] - times[s.n - 1 - k]
  return span > 0 ? span / k : 0
}

export function barTime(s: Series, i: number): number {
  // On a range series the time is data rather than arithmetic. Off either end
  // it clamps: the chart pans into empty space to the right of the newest bar,
  // and every bar out there happened at the same moment as the last real one,
  // which is to say, it has not happened.
  //
  // The index is rounded first, and that is not a tidy-up. Callers pass a
  // fractional index on purpose, a click lands between two bar centres and a
  // timed series interpolates it, which is what puts a drawing where it was
  // dropped rather than snapped to a bar. A range series has nothing to
  // interpolate across, and reading a typed array at 1.5 returns undefined:
  // the anchor then carried no time at all, JSON dropped the field on the way
  // to localStorage, and every drawing placed on a range chart with the magnet
  // off came back anchored to the start of the series. One rounding, here,
  // rather than at each of the call sites that could forget it.
  if (s.times) {
    if (s.n === 0) return s.t0
    const k = Math.round(i)
    if (k < 0) return s.times[0]
    if (k >= s.n) {
      // Out past the newest bar. It clamped here, which meant every slot in the
      // empty space reported the same moment: two anchors dropped out there
      // were the same anchor, so the measure tool spanned nothing and could not
      // be used to the right of the market at all. Projected instead, at the
      // rate bars have been closing.
      const slot = slotMS(s)
      return slot > 0 ? s.times[s.n - 1] + (k - (s.n - 1)) * slot : s.times[s.n - 1]
    }
    return s.times[k]
  }
  return s.t0 + i * s.step
}

/**
 * The index of the bar covering time `t`.
 *
 * On a timed series this is a division. On a range series it is a binary search
 * over `times`, which is the whole cost of the shape: a drawing anchored in
 * time, and they all are, see lib/drawings, has to find its bar rather than
 * compute it.
 *
 * Returns a fractional index on a timed series so a drawing sits where it was
 * placed rather than snapping to a bar; on a range series it returns the bar
 * whose open is at or before `t`, because there is nothing between two bars to
 * interpolate across.
 */
export function indexAtTime(s: Series, t: number): number {
  if (!s.times) return s.step ? (t - s.t0) / s.step : 0
  if (s.n === 0) return 0
  const times = s.times
  if (t <= times[0]) return 0
  // The other half of the projection above, so a drawing anchored in the empty
  // space comes back where it was dropped rather than pinned to the last bar.
  // It walks left on its own as the market fills the space in: once a real bar
  // carries that time, the search below is what answers.
  if (t >= times[s.n - 1]) {
    const slot = slotMS(s)
    return slot > 0 ? (s.n - 1) + (t - times[s.n - 1]) / slot : s.n - 1
  }

  let lo = 0
  let hi = s.n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** The most recent close, or NaN on an empty series. */
export function lastClose(s: Series): number {
  return s.n > 0 ? s.close[s.n - 1] : NaN
}

/**
 * Splice a page of older history onto the front of a series.
 *
 * This is the one operation in this file that can put a wrong price on the
 * chart, so it refuses far more than it accepts. Every bar the chart draws is
 * addressed by `t0 + i * step`, which means prepending is not "add some bars at
 * the front", it moves every index in the series, including the one marking
 * the candle that is still forming. Get that wrong by one and the chart draws
 * the live price on yesterday's candle.
 *
 * What it refuses, and why each one is a real hazard rather than defensive
 * decoration:
 *
 *   - **A different symbol.** A response can land after the pane has moved on.
 *     Splicing it would draw one market's history under another's name.
 *   - **A different step.** Same, for a timeframe switch in flight.
 *   - **Bars off the grid.** If `(t - t0)` is not a whole number of steps the
 *     venue is answering on a different boundary than the series was built on,
 *     and rounding them into place would shift real prices onto the wrong
 *     times.
 *   - **Nothing older than we hold.** A venue that ignores the paging
 *     parameters answers with its newest bars. Those must never be written: the
 *     live path owns everything from `t0` forward, and a stale copy of the
 *     present pasted over it is exactly the failure this whole guard exists
 *     for.
 *
 * On any of those the series is returned untouched. Drawing four days of
 * history is a small disappointment; drawing the wrong price is not.
 */
export function prepend(
  s: Series, bars: WireBar[], stepMs: number, symbol: string,
): Series {
  if (!s.step || !bars.length) return s
  if (stepMs !== s.step) return s
  if (symbol && s.symbol && symbol !== s.symbol) return s
  if (s.n === 0) return fromHistory(bars, stepMs, symbol || s.symbol)

  // Only what is genuinely older than the first bar we hold. An overlapping
  // page is not an error, venues are inclusive of their bounds in different
  // ways, but the overlap itself is discarded rather than written.
  const older = bars.filter((b) => Number.isFinite(b?.t) && b.t < s.t0)
  if (!older.length) return s

  for (const b of older) {
    const offset = (s.t0 - b.t) / stepMs
    if (!Number.isInteger(offset)) return s
  }

  let earliest = older[0].t
  for (const b of older) if (b.t < earliest) earliest = b.t

  const shift = (s.t0 - earliest) / stepMs
  if (!Number.isInteger(shift) || shift <= 0) return s

  const n = shift + s.n
  const a = emptyArrays(n + GROW)

  // The existing series, moved right by exactly the number of bars being put in
  // front of it. Copied rather than mutated: every index into this series
  // changes, so there is no version of this that is safe to do in place.
  a.open.set(s.open.subarray(0, s.n), shift)
  a.high.set(s.high.subarray(0, s.n), shift)
  a.low.set(s.low.subarray(0, s.n), shift)
  a.close.set(s.close.subarray(0, s.n), shift)
  a.volume.set(s.volume.subarray(0, s.n), shift)
  a.turnover.set(s.turnover.subarray(0, s.n), shift)

  for (const b of older) {
    const i = Math.round((b.t - earliest) / stepMs)
    if (i < 0 || i >= shift) continue
    a.open[i] = b.o
    a.high[i] = b.h
    a.low[i] = b.l
    a.close[i] = b.c
    a.volume[i] = b.v
    a.turnover[i] = b.q
  }

  // A bar the venue skipped is flat at the previous close, the same rule the
  // rest of this file follows. Before the first bar of the page there is no
  // previous close, so its own open stands in.
  let last = older[0].o
  for (let i = 0; i < shift; i++) {
    if (a.close[i] === 0 && a.open[i] === 0) {
      a.open[i] = a.high[i] = a.low[i] = a.close[i] = last
    } else {
      last = a.close[i]
    }
  }

  return {
    ...s,
    ...a,
    n,
    t0: earliest,
    // The whole reason this function is written out longhand. The forming
    // candle is the same candle it was; its index is not.
    formingIndex: s.formingIndex === null ? null : s.formingIndex + shift,
  }
}

/**
 * Build a range series from the closed bars the snapshot carried.
 *
 * Unlike `fromHistory` there is no grid to place bars on and no gap to fill:
 * range bars are consecutive by construction, each one opens where the last
 * closed, so position in the response *is* position in the series, and the
 * `seq` on each bar is what keeps that true for everything that arrives later.
 *
 * A bar the feed marked as following a reconnect is recorded rather than
 * repaired. There is nothing to repair it with: the market may have completed
 * whole bars inside the hole and no venue publishes range candles to ask.
 */
export function fromRangeBars(bars: WireBar[], symbol: string, lead: SessionLead | null = null): Series {
  const cap = bars.length + GROW
  const a = emptyArrays(cap)
  const times = new Float64Array(cap)
  const gaps = new Set<number>()

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    a.open[i] = b.o
    a.high[i] = b.h
    a.low[i] = b.l
    a.close[i] = b.c
    a.volume[i] = b.v
    a.turnover[i] = b.q
    times[i] = b.t
    if (b.gap) gaps.add(i)
  }

  return {
    ...a, times, gaps,
    turnoverExact: true,
    n: bars.length,
    t0: bars.length ? bars[0].t : 0,
    // The switch. Everything that would divide by a step reads this as "ask
    // `times` instead".
    step: 0,
    seqBase: bars.length ? (bars[0].seq ?? 1) : 0,
    symbol,
    formingIndex: null,
    lead,
  }
}

/**
 * Fold one range bar into the series, placing it by its sequence number.
 *
 * By sequence and not by arrival, because arrival order is not dependable. The
 * server coalesces forming bars but queues closed ones, and flushes the closed
 * ones first, so a forming update for bar 400 can arrive after bar 400's own
 * close. Placed by arrival that reopens a finished candle and the chart grows a
 * bar it should not have; placed by sequence it simply overwrites bar 400 with
 * the same numbers, which is a no-op.
 *
 * A bar older than the series start is dropped rather than prepended. Range
 * history only ever arrives in the snapshot, and splicing a stray late frame
 * onto the front would move every index, including the forming one, under a
 * chart that is already drawn.
 */
export function applyRangeBar(s: Series, bar: WireBar, final: boolean): Series {
  const seq = bar.seq ?? 0
  if (seq <= 0) return s

  // The first bar to arrive on an empty series sets the origin.
  if (s.n === 0 && s.seqBase === 0) {
    s = { ...s, seqBase: seq, t0: bar.t }
  }

  const i = seq - s.seqBase
  if (i < 0) return s

  let next = growRange(s, i + 1)
  const times = next.times!

  next.open[i] = bar.o
  next.high[i] = bar.h
  next.low[i] = bar.l
  next.close[i] = bar.c
  next.volume[i] = bar.v
  next.turnover[i] = bar.q
  times[i] = bar.t

  // Any bar skipped between what we hold and this one is flat at the last
  // close, the same rule the timed path follows, a zero would be drawn as a
  // candle at the origin and drag the price scale down to meet it.
  if (i > next.n) {
    const last = next.n > 0 ? next.close[next.n - 1] : bar.o
    const lastT = next.n > 0 ? times[next.n - 1] : bar.t
    for (let k = next.n; k < i; k++) {
      next.open[k] = next.high[k] = next.low[k] = next.close[k] = last
      next.volume[k] = 0
      next.turnover[k] = 0
      times[k] = lastT
    }
  }

  const gaps = bar.gap && !next.gaps.has(i) ? new Set(next.gaps).add(i) : next.gaps
  const n = Math.max(next.n, i + 1)
  // Same rule as the timed path: a closed bar only clears the forming marker
  // when it is the bar that was forming.
  const forming = final ? (next.formingIndex === i ? null : next.formingIndex) : i

  return { ...next, gaps, n, formingIndex: forming }
}

/** grow, for a series carrying a time per bar. */
function growRange(s: Series, need: number): Series {
  if (need <= s.open.length && s.times) return { ...s }
  const cap = Math.max(need, s.open.length) + GROW
  const next = emptyArrays(cap)
  next.open.set(s.open)
  next.high.set(s.high)
  next.low.set(s.low)
  next.close.set(s.close)
  next.volume.set(s.volume)
  next.turnover.set(s.turnover)
  const times = new Float64Array(cap)
  if (s.times) times.set(s.times)
  return { ...s, ...next, times }
}

import { useEffect, useState } from 'react'
import { fetchCandles } from './ws.ts'
import { DEFAULT_VENUE } from '../../shared/lib/venues.js'
import { splitKey } from './keys.js'

/**
 * The previous session's levels, from the venue's own daily and weekly candles.
 *
 * Numbers a perp trader reads before anything else, and the only honest way to
 * get them is to ask the exchange for its daily bars rather than to fold the
 * intraday ones on screen: a 1m chart holds a few hours, and a "prior day high"
 * computed from the visible window is the high of whatever happened to be
 * loaded. That figure would be wrong in the worst way, plausible, on the axis,
 * and quietly different from what every other terminal shows.
 *
 * The same rule for every level here: a bar the venue has finished, or nothing.
 * A month with a day missing from the venue's answer is not drawn at all,
 * because its high might have been on the missing day.
 */

/** A bar off the wire as numbers, or null if any of it is not a real price. */
function asBar(b) {
  const openMS = Number(b?.t)
  const bar = {
    openMS,
    open: Number(b?.o),
    high: Number(b?.h),
    low: Number(b?.l),
    close: Number(b?.c),
  }
  if (!isFinite(openMS)) return null
  for (const k of ['open', 'high', 'low', 'close']) if (!(bar[k] > 0)) return null
  if (bar.low > bar.high) return null
  return bar
}

/**
 * The last bar that is actually finished.
 *
 * Closed is decided by the clock rather than by position in the array, because
 * the venues do not agree about either. A venue can return the day in progress
 * as the last row; a bar's own open plus one step is the only test that does not
 * depend on that.
 *
 * The day boundary is the venue's, not ours. Taking the last closed bar rather than doing arithmetic on UTC
 * midnight means the levels drawn are the ones belonging to the same daily
 * candle the chart itself would draw at the 1d timeframe, whatever the venue
 * thinks a day is. The same holds for weeks.
 *
 * @param {{t: number, o: number, h: number, l: number, c: number}[]} bars oldest first
 * @param {number} stepMS length of one bar, from the same response
 * @param {number} nowMS
 * @returns {{openMS: number, open: number, high: number, low: number, close: number} | null}
 */
export function lastClosed(bars, stepMS, nowMS = Date.now()) {
  if (!Array.isArray(bars) || !bars.length) return null
  if (!(stepMS > 0) || !isFinite(nowMS)) return null

  let best = null
  let bestMS = -Infinity
  for (const b of bars) {
    const openMS = Number(b?.t)
    if (!isFinite(openMS)) continue
    // Still running. Its high and low are not the day's yet.
    if (openMS + stepMS > nowMS) continue
    if (openMS > bestMS) {
      bestMS = openMS
      best = b
    }
  }
  // A gap in the venue's history is a gap, not a level. Nothing is drawn rather
  // than something drawn from a bar that does not exist.
  return best ? asBar(best) : null
}

/**
 * The bar in progress, if the venue has opened it. Today's open is its open,
 * and it is the venue's own figure, the first trade of its day, rather than
 * yesterday's close, which is a different number on every venue that trades
 * through midnight.
 */
export function running(bars, stepMS, nowMS = Date.now()) {
  if (!Array.isArray(bars) || !(stepMS > 0) || !isFinite(nowMS)) return null
  for (const b of bars) {
    const openMS = Number(b?.t)
    if (openMS <= nowMS && nowMS < openMS + stepMS) return asBar(b)
  }
  return null
}

/**
 * Which calendar month a daily bar belongs to, as `YYYY-MM`.
 *
 * Read at the middle of the bar rather than at its open. A day cut at another
 * hour than midnight opens on the previous UTC date, so its open is in the
 * wrong month on the last day of every month; the middle of any day, cut at any hour within twelve
 * of UTC midnight, is on the date the venue means.
 */
export function monthOf(openMS, stepMS = 86400000) {
  const d = new Date(openMS + stepMS / 2)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function daysIn(month) {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function monthBefore(month) {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/**
 * The previous calendar month, folded from the venue's own daily candles.
 *
 * Folding is exact here, not an approximation: a month is a whole number of
 * the venue's days, so its high is the highest daily high, its low the lowest
 * daily low, its open the first day's open and its close the last day's
 * close. What it depends on is every day being there, and that is checked
 * rather than hoped: one day short and the month is not drawn.
 *
 * The month in progress is the one the newest day belongs to. When the venue
 * has not yet opened today's bar, that is the day after the newest one.
 */
export function priorMonth(bars, stepMS, nowMS = Date.now()) {
  if (!Array.isArray(bars) || !bars.length) return null
  if (!(stepMS > 0) || !isFinite(nowMS)) return null
  let newest = -Infinity
  for (const b of bars) {
    const t = Number(b?.t)
    if (isFinite(t) && t > newest) newest = t
  }
  if (!isFinite(newest)) return null
  const today = newest + stepMS <= nowMS ? newest + stepMS : newest
  const want = monthBefore(monthOf(today, stepMS))

  const days = []
  const seen = new Set()
  for (const b of bars) {
    const t = Number(b?.t)
    if (!isFinite(t) || t + stepMS > nowMS || monthOf(t, stepMS) !== want) continue
    if (seen.has(t)) continue
    const bar = asBar(b)
    if (!bar) return null
    seen.add(t)
    days.push(bar)
  }
  if (days.length !== daysIn(want)) return null
  days.sort((a, b) => a.openMS - b.openMS)
  let high = -Infinity
  let low = Infinity
  for (const d of days) {
    if (d.high > high) high = d.high
    if (d.low < low) low = d.low
  }
  return {
    openMS: days[0].openMS,
    open: days[0].open,
    high,
    low,
    close: days[days.length - 1].close,
    month: want,
  }
}

/** When the levels from this daily bar stop being the previous day's. */
export function expiresAt(prior, stepMS) {
  if (!prior || !(stepMS > 0)) return 0
  // The bar after it closes one step later, and that is the moment "yesterday"
  // means a different day.
  return prior.openMS + 2 * stepMS
}

/**
 * Every session level for one market, from one daily and one weekly answer.
 *
 * @returns {{day: object|null, today: object|null, week: object|null, month: object|null}}
 */
export function sessionLevels(daily, weekly, nowMS = Date.now()) {
  const d = daily || {}
  const w = weekly || {}
  return {
    day: lastClosed(d.bars, d.step_ms, nowMS),
    today: running(d.bars, d.step_ms, nowMS),
    week: lastClosed(w.bars, w.step_ms, nowMS),
    month: priorMonth(d.bars, d.step_ms, nowMS),
  }
}

// Enough daily bars to hold the whole previous month and all of this one so
// far: 31 + 31, and a few spare for a venue that is late opening today's bar.
const DAILY_BARS = 66

/**
 * Session levels for every market on screen, refreshed when the day turns.
 *
 * One pair of requests per market, not per pane: two charts of the same symbol
 * are the same numbers. The refresh is scheduled at the day boundary rather
 * than polled, because these change exactly then. A week and a month both end
 * on a day boundary of the same venue, so the one timer covers all three.
 *
 * @param {{venue: string, symbol: string}[]} markets
 * @returns {Record<string, {day, today, week, month}>} keyed venue:symbol
 */
export function useSessionLevels(markets) {
  const [levels, setLevels] = useState({})

  // The markets as a string, so an array rebuilt every render does not refetch.
  const wanted = [...new Set(
    (markets || [])
      .filter((m) => m && m.symbol)
      .map((m) => `${m.venue || DEFAULT_VENUE}:${m.symbol}`),
  )].sort().join(',')

  useEffect(() => {
    if (!wanted) {
      setLevels({})
      return undefined
    }

    let alive = true
    const keys = wanted.split(',')
    const timers = []

    const load = async (key) => {
      const [venue, symbol] = splitKey(key)
      try {
        const [daily, weekly] = await Promise.all([
          fetchCandles('1d', DAILY_BARS, symbol, venue),
          // The venue's own weekly candle rather than seven daily ones, so the
          // week starts where the venue says it does.
          fetchCandles('1w', 3, symbol, venue).catch(() => null),
        ])
        if (!alive) return
        const at = sessionLevels(daily, weekly)
        setLevels((cur) => ({ ...cur, [key]: at }))
        if (!at.day) return
        // Ask again just after the boundary, with a few seconds of slack for the
        // venue to publish the closing bar.
        const wait = expiresAt(at.day, daily.step_ms) + 5000 - Date.now()
        if (wait > 0) timers.push(setTimeout(() => { if (alive) load(key) }, wait))
      } catch {
        // Silent: these are levels on a chart, not an order. The next pane change
        // or day boundary tries again, and until then the chart draws nothing
        // rather than a number nobody stands behind.
        if (alive) setLevels((cur) => ({ ...cur, [key]: null }))
      }
    }

    keys.forEach(load)

    return () => {
      alive = false
      timers.forEach(clearTimeout)
    }
  }, [wanted])

  return levels
}

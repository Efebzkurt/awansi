// The arithmetic behind the profile's P&L calendar, kept apart from the
// drawing so it can be checked on its own. See portfolio.js for the series.

import { points } from './portfolio.js'

/** A local day as a key: 2026-10-30. */
export function dayKey(d) {
  const two = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** Local midnight of the day `d` falls on. */
export function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** The Monday on or before `d`, at midnight. Weeks run Monday to Sunday. */
export function startOfWeek(d) {
  const s = startOfDay(d)
  return new Date(s.getFullYear(), s.getMonth(), s.getDate() - ((s.getDay() + 6) % 7))
}

/** `d` moved by `n` days, kept at local midnight across a clock change. */
export function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

/** The value of a step series at `ms`: the last reading at or before it. */
function at(pts, ms) {
  let v = null
  for (const [t, x] of pts) {
    if (t > ms) break
    v = x
  }
  return v
}

/**
 * What the account made on each local day, keyed by dayKey.
 *
 * Hyperliquid's profit series, not the trades' realized PnL: it marks open
 * positions to the market, so a position held for a week shows its gains and
 * losses on the days they happened rather than all on the day it was closed.
 *
 * Every window counts from zero at its own start, so they are never joined
 * into one line. A day is the change across it inside one window: the finest
 * of week, month and all that reaches back to the day's start. Before the
 * account's first reading it had made nothing, so `all` stands in as zero
 * there, which is what lets the first day count.
 *
 * Days with nothing on record before them, and days still to come, are left
 * out rather than written as a zero that was never measured.
 */
export function dailyPnl(port, now = Date.now()) {
  const windows = ['week', 'month', 'all']
    .map((id) => ({ id, pts: points(port?.[id]?.pnl) }))
    .filter((w) => w.pts.length > 0)
  const all = windows.find((w) => w.id === 'all')
  const out = new Map()
  if (!all) return out

  let day = startOfDay(new Date(all.pts[0][0]))
  while (day.getTime() <= now) {
    const from = day.getTime()
    const to = Math.min(addDays(day, 1).getTime() - 1, now)
    const w = windows.find((x) => x.pts[0][0] <= from) || all
    const a = at(w.pts, from) ?? 0
    const b = at(w.pts, to) ?? a
    out.set(dayKey(day), b - a)
    day = addDays(day, 1)
  }
  return out
}

/** The sum of the days given that are on record, or null when none are. */
export function total(days, pnl) {
  let sum = 0
  let any = false
  for (const d of days) {
    const v = pnl.get(dayKey(d))
    if (v == null) continue
    sum += v
    any = true
  }
  return any ? sum : null
}

/** The seven days of the week `anchor` is in, Monday first. */
export function weekDays(anchor) {
  const s = startOfWeek(anchor)
  return Array.from({ length: 7 }, (_, i) => addDays(s, i))
}

/**
 * A month as the rows of a wall calendar: whole weeks, Monday first, with
 * the days of the months either side filling the first and last row. Those
 * are marked `out` so the drawing can step them back.
 */
export function monthGrid(anchor) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
  const rows = []
  for (let d = startOfWeek(first); d <= last; d = addDays(d, 7)) {
    rows.push(Array.from({ length: 7 }, (_, i) => {
      const day = addDays(d, i)
      return { day, out: day.getMonth() !== anchor.getMonth() }
    }))
  }
  return rows
}

/** Every day of the month `anchor` is in. */
export function monthDays(anchor) {
  const n = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()
  return Array.from({ length: n }, (_, i) => new Date(anchor.getFullYear(), anchor.getMonth(), i + 1))
}

/**
 * What the account was worth at `ms`, from the value series of the finest
 * window that reaches back to it, the same choice dailyPnl makes. A moment
 * when the account was empty, or before its first reading, takes the first
 * money it held after it, its first deposit; null when it never held any.
 */
export function valueAt(port, ms) {
  const windows = ['week', 'month', 'all']
    .map((id) => points(port?.[id]?.value))
    .filter((pts) => pts.length > 0)
  if (windows.length === 0) return null
  const pts = windows.find((p) => p[0][0] <= ms) || windows[windows.length - 1]
  const v = at(pts, ms)
  return v > 0 ? v : pts.find(([t, x]) => t >= ms && x > 0)?.[1] ?? null
}

/**
 * One day in four figures, for the recap under the calendar.
 *
 * Profits and losses are the positions closed that day, the winners and the
 * losers added up apart, after fees and funding: the same realized PnL the
 * position history shows for each. Volume is every fill that day at its
 * notional, whichever way it went. The balance change is what the account
 * made that day by Hyperliquid's own reckoning, the calendar's own figure, as
 * a share of what it was worth when the day began; none when it began empty.
 */
export function dayRecap({ positions = [], trades = [], change = null, start = null }) {
  let profit = 0
  let loss = 0
  for (const p of positions) {
    const v = Number(p.realized_pnl)
    if (!Number.isFinite(v)) continue
    if (v > 0) profit += v
    else loss += v
  }
  let volume = 0
  for (const t of trades) {
    const q = Number(t.quote_qty)
    const v = Number.isFinite(q) && q !== 0 ? q : Number(t.price) * Number(t.qty)
    if (Number.isFinite(v)) volume += Math.abs(v)
  }
  const pct = change != null && start > 0 ? (change / start) * 100 : null
  return { profit, loss, volume, change, pct }
}

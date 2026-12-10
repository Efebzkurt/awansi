import { useEffect, useState } from 'react'
import { fmt } from '../../../shared/lib/format.js'

// What this account has on, under the chart that put it there.
//
// The chart shows one market at a time and draws one position and one order on
// it. This is the other question, "what is out there, on everything", and
// until now the only answer was the exchange's own app. An order you cannot see
// is an order you forget you placed, which is how a limit from Tuesday fills on
// Thursday; a position you cannot see is worse.
//
// Two tabs rather than two panels stacked. They answer the same question at two
// stages of the same trade, what is waiting, and what is on, and a trader
// looks at one of them at a time. Stacked, each would get half the height and
// neither would hold a day's worth of rows.
//
// Read from the same live maps the chart draws from, so a row here and a line
// there can never disagree: both are the private stream, merged over what the
// ledger knows.

// Which of the three things this order is. The purpose is the venue's own word
// where it gave one, and an entry where it did not, an order with no purpose
// is one placed somewhere else, and it is an entry until it says otherwise.
//
// Capitalised here rather than by CSS, because this column is prose and not a
// heading: the uppercase treatment belongs to the .micro labels above it, and
// applying it to a value would make "LIMIT" look like another one of them.
//
// A target is a Take Profit Market and a stop, or a stop entry, is a Stop
// Market: that is what the venue holds.
export function kindOf(o) {
  if (o.purpose === 'tp') return 'Take Profit Market'
  if (o.purpose === 'sl') return 'Stop Market'
  if (o.reduce_only) return 'Exit'
  return o.type === 'limit' ? 'Limit' : 'Stop Market'
}

// The price this order is waiting at. A trigger for the ones that have one, the
// limit price for the rest; a market order that is still resting has neither and
// is on its way to a fill as this renders.
export const restingAt = (o) => o.price || o.trigger_price || 0

// How long until the next funding charge, as h:mm or m:ss in the last hour.
//
// Ticking, unlike every other figure on these rows. A countdown that does not
// count is a timestamp with the units filed off, and this one is read for the
// same reason people watch a clock: what it says changes what you do in the
// next few minutes, which is whether to be in this position when the charge
// lands.
export function until(ms, now) {
  const s = Math.round((ms - now) / 1000)
  if (!isFinite(s) || s <= 0) return 'due'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${sec}s`
  return `${m}m ${sec}s`
}

// The clock the countdowns share.
//
// One interval for the whole panel rather than one per row: eight positions
// would otherwise be eight timers waking the page a second apart, and they
// would drift out of step with each other on screen.
export function useNow(on) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return undefined
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

// When an order was placed, as a clock time rather than an age.

//
// Every exchange states this absolutely and they are right to: "3h" is computed
// at the moment of a render, and a resting order can sit for a day without one.
// A relative age on a row that does not re-render is a number that quietly
// stops being true, and the whole point of this column is the order nobody has
// looked at since Tuesday.
//
// The day is dropped for orders placed today, which is most of them, and kept
// for the rest, 09:41 answers "this morning or an hour ago" at a glance, and
// nothing else on the row is a time for it to be confused with.
export function placedAt(ms) {
  if (!ms) return '-'
  const d = new Date(ms)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === new Date().toDateString()) return hm
  return `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} ${hm}`
}

// What a position is worth, in the register a size is read in rather than the
// one a price is. Three significant figures and a suffix: this number answers
// "how big is this" and is never typed into anything, so 10.4k is the whole of
// what it has to say and 10,432.18 would be four digits of noise beside a
// quantity that is already exact.
//
// In `unit`, the coin the market is quoted in (10.4k USDC, 10.4k USDT). It was
// a dollar sign, and nothing on a USDC or a USDT market is dollars.
export function money(n, unit) {
  const [div, suffix] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'k'] : [1, '']
  const v = n / div
  return `${fmt(v, v >= 100 || suffix === '' ? 0 : 1)}${suffix} ${unit}`
}

/**
 * Where a resting order's protection can be found, whichever way the venue
 * keeps it.
 *
 * Two shapes: a plan the entry carries as `tp` and `sl` fields until it
 * fills, and a target and a stop resting as orders of their own, two more
 * rows. A cell that read only the first would say an order is unprotected
 * while the stop that protects it is on the line below.
 *
 * Keyed by venue and symbol, because that is the grain the venue works at: the
 * legs it rests do not name the order they belong to.
 */
/**
 * How many limit closes are resting on each market.
 *
 * A limit close is a reduce-only limit that is not a target or a stop, which is
 * what the position row's limit button sends. Counted so that button can say
 * one is already out: pressing it again rests a second,
 * and until now the only way to know was to go and look at the other tab.
 */
export function limitClosesByMarket(rows) {
  const by = new Map()
  for (const o of rows) {
    if (!o.reduce_only || o.type !== 'limit') continue
    if (o.purpose === 'tp' || o.purpose === 'sl') continue
    const key = `${o.venue}:${o.symbol}`
    by.set(key, (by.get(key) || 0) + 1)
  }
  return by
}

export function protectionByMarket(rows) {
  const by = new Map()
  for (const o of rows) {
    if (o.purpose !== 'tp' && o.purpose !== 'sl') continue
    const level = o.trigger_price || o.price || 0
    if (level <= 0) continue
    const key = `${o.venue}:${o.symbol}`
    const cur = by.get(key) || { tp: 0, sl: 0 }
    cur[o.purpose] = level
    by.set(key, cur)
  }
  return by
}

/** Whether this row is an entry, and so has a bracket to arrange. */
export const isEntry = (o) => !o.reduce_only && (!o.purpose || o.purpose === 'entry')

// The trades widget's arithmetic, apart from the screen so it can be tested.
//
// The daemon sends the prints on the widget's market a tab has not had yet,
// oldest first, each numbered across the board it came from. The first frame
// after a pick is everything the daemon holds on that market, so a market
// picked again opens on its recent trades rather than filling one at a time.

import { short } from './marketStats.js'

/**
 * How many prints the tab keeps, and how many it draws.
 *
 * More kept than drawn, because the list can be cut to prints over a size: on
 * BTC one print in a hundred is over $100K, and a list of only the last 200
 * cut to those would be two rows. The daemon sends its last 200 on a pick;
 * what is kept past that is what this tab has seen since.
 */
export const TAPE_KEEP = 1000
export const TAPE_SHOWN = 200

/** How far back the buy and sell split above the list reaches. */
export const FLOW_MS = 60_000

/**
 * The list with a frame's prints added: newest first, each print once,
 * at most `keep` of them.
 *
 * Once by number, because a tab that reconnects is sent the daemon's whole
 * tape again, and the prints it already has must not be drawn twice.
 */
export function mergeTape(held, prints, keep = TAPE_KEEP) {
  if (!prints?.length) return held
  const top = held.length ? held[0].seq : 0
  const fresh = []
  for (let i = prints.length - 1; i >= 0; i--) {
    const p = prints[i]
    if (p && p.seq > top) fresh.push(p)
  }
  if (!fresh.length) return held
  fresh.sort((a, b) => b.seq - a.seq)
  return fresh.concat(held).slice(0, keep)
}

/** What a print was worth, in the quote. */
export const notional = (p) => (Number(p?.price) || 0) * (Number(p?.qty) || 0)

/**
 * What was bought and what was sold on the list in the last `windowMs` before
 * `now`, in the quote, and the buyers' share of it. Zero of both is a share
 * of NaN: nothing traded is not an even market.
 */
export function flow(list, now, windowMs = FLOW_MS) {
  let buy = 0
  let sell = 0
  for (const p of list || []) {
    if (now - p.at_ms > windowMs) break
    if (p.side === 'buy') buy += notional(p)
    else sell += notional(p)
  }
  const total = buy + sell
  return { buy, sell, share: total > 0 ? buy / total : NaN }
}

/**
 * The smallest print the list shows, in the quote, 0 for every print. A big
 * print on BTC is a small fortune on a coin that trades a thousandth of its
 * volume, so the line is the reader's to set, not one figure for every market.
 */
export const MIN_LINES = [0, 10_000, 50_000, 100_000, 500_000, 1_000_000]

/**
 * The largest print the list shows, below the line rather than at it, 0 for
 * no limit: "under $50K" and "$50K and over" split the tape between them with
 * nothing in both.
 */
export const MAX_LINES = [0, 10_000, 50_000, 100_000, 500_000, 1_000_000]

/**
 * The size range with one end moved. A range that would hold nothing, a
 * maximum at or under the minimum, gives up the end that was not moved: the
 * reader's newest choice is the one that stands.
 */
export function withMin({ max = 0 } = {}, min) {
  return { min, max: max > 0 && min > 0 && max <= min ? 0 : max }
}
export function withMax({ min = 0 } = {}, max) {
  return { max, min: max > 0 && min > 0 && max <= min ? 0 : min }
}

/**
 * Which side's prints the list shows: every print, only buys (a buyer lifting
 * the ask), or only sells (a seller hitting the bid).
 */
export const SIDES = ['all', 'buy', 'sell']

/**
 * The prints to draw: those on the `side` chosen worth `min` or more and less
 * than `max`, newest first, at most `shown` of them. The minute's flow above
 * the list is read from every print, not from these: it is the market's
 * buying and selling, not one size's or one side's.
 */
export function listed(list, { min = 0, max = 0, side = 'all' } = {}, shown = TAPE_SHOWN) {
  const out = []
  for (const p of list || []) {
    if (out.length >= shown) break
    if (side !== 'all' && p.side !== side) continue
    const v = notional(p)
    if (min > 0 && v < min) continue
    if (max > 0 && v >= max) continue
    out.push(p)
  }
  return out
}

/**
 * What the size column is written in: the print's value in dollars, which is
 * what the minimum is set in and what reads the same on every market, or the
 * coin amount the venue printed.
 */
export const SIZE_UNITS = ['usd', 'coin']

/**
 * A print's size in the unit chosen: `$12.3K` for its value, or the coin
 * amount to `qdp` places. The other one is what the row says on hover.
 */
export function sizeText(p, unit, qdp = 4) {
  if (unit === 'coin') {
    const q = Number(p?.qty) || 0
    return q.toLocaleString('en-US', { minimumFractionDigits: qdp, maximumFractionDigits: qdp })
  }
  return `$${short(notional(p))}`
}

/** The time of a print, h:mm:ss in UTC like every other time on the desk. */
export function clockOf(ms) {
  const d = new Date(ms)
  const two = (n) => String(n).padStart(2, '0')
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`
}

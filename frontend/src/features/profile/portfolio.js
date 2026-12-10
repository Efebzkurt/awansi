// The arithmetic behind the profile's two cards, kept apart from the drawing
// so it can be checked on its own.

/** The chart's windows, by the name the server sends each under. */
export const WINDOWS = [
  { id: 'day', label: '1D', since: 'Past 24 hours' },
  { id: 'week', label: '1W', since: 'Past week' },
  { id: 'month', label: '1M', since: 'Past month' },
  { id: 'all', label: 'ALL', since: 'All time' },
]

/** A series of [ms, "amount"] pairs as numbers, oldest first, bad rows dropped. */
export function points(series) {
  return (series || [])
    .map(([ms, amount]) => [Number(ms), Number(amount)])
    .filter(([ms, v]) => Number.isFinite(ms) && Number.isFinite(v))
    .sort((a, b) => a[0] - b[0])
}

/**
 * What trading made over a window: the profit series measured from its own
 * first reading, so the line starts at zero whatever the window is.
 *
 * The profit series rather than the account's value, because the value moves
 * with every deposit and withdrawal and this is meant to say how the trading
 * went, not how much money was put in.
 */
export function pnlSince(window) {
  const pts = points(window?.pnl)
  if (pts.length === 0) return { line: [], change: 0 }
  const base = pts[0][1]
  const line = pts.map(([ms, v]) => [ms, v - base])
  return { line, change: line[line.length - 1][1] }
}

/**
 * A window's change as an amount and a share of what the account was worth
 * when the window began: the day under the balance, and the chosen period
 * under the profit figure. An account that began the window empty is measured
 * from the first money it held, its first deposit; no share when it never held
 * any, which is a division by zero and not a meaningful percentage.
 */
export function periodChange(window) {
  const { change } = pnlSince(window)
  const start = points(window?.value).find(([, v]) => v > 0)?.[1]
  const pct = start > 0 ? (change / start) * 100 : null
  return { change, pct }
}

/**
 * What can be put into a new order now, across every connected exchange: the
 * free part of every collateral asset, the same assets the header's total adds
 * up. A venue that could not be read adds nothing, and so does one whose sheet
 * has not arrived; `null` when no venue has said anything yet, so the card can
 * draw a dash rather than a zero it would have to take back.
 */
export function availableToTrade(balances) {
  let sum = 0
  let read = false
  for (const b of Object.values(balances || {})) {
    if (!b || b.error || !b.assets) continue
    read = true
    for (const row of b.assets) sum += Number(row.free) || 0
  }
  return read ? sum : null
}

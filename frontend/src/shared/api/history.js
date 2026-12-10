// The history routes. See internal/server/history.go and position_chart.go.

import { authFetch } from './session.js'

/** The path for one page of one history tab. */
export function historyPath(kind, { venue, symbol, from, to, cursor }) {
  const q = new URLSearchParams()
  if (venue) q.set('venue', venue)
  if (symbol) q.set('symbol', symbol)
  q.set('from', String(Math.floor(from)))
  q.set('to', String(Math.floor(to)))
  if (cursor) q.set('cursor', cursor)
  const path = kind === 'trades' || kind === 'positions' ? kind : 'orders'
  return `/api/history/${path}?${q}`
}

/**
 * One page. Rejects on anything but a 200, with the server's own sentence where
 * it sent one, so the tab can say what went wrong rather than show an empty
 * list as if the account had done nothing.
 */
export async function fetchHistory(kind, args) {
  const r = await authFetch(historyPath(kind, args))
  if (!r.ok) {
    let msg = `The history could not be read (${r.status}).`
    try {
      const j = await r.json()
      if (j?.error) msg = j.error
    } catch { /* not JSON, keep the status */ }
    throw new Error(msg)
  }
  return r.json()
}

/** The path for the chart under one closed position. */
export function positionChartPath({ venue, symbol, id }) {
  const q = new URLSearchParams({ venue, symbol, id })
  return `/api/history/positions/chart?${q}`
}

/**
 * The chart under one closed position: the candles around it and its fills.
 * See internal/account/position_chart.go. Rejects as fetchHistory does.
 */
export async function fetchPositionChart(args) {
  const r = await authFetch(positionChartPath(args))
  if (!r.ok) {
    let msg = `The chart could not be read (${r.status}).`
    try {
      const j = await r.json()
      if (j?.error) msg = j.error
    } catch { /* not JSON, keep the status */ }
    throw new Error(msg)
  }
  return r.json()
}

import { useEffect, useState } from 'react'

/**
 * Settled funding rates for one market, from the venue's own history.
 *
 * Asked for from a day before the first bar on the chart, so the first bar
 * already has the settlement before it: rates settle every eight hours at
 * most, and a pane that starts blank for a third of a day is a pane that
 * looks broken.
 *
 * Refreshed every five minutes while it is wanted. Settlements are hours
 * apart, so this is about a new one arriving promptly rather than about
 * anything drifting.
 */
const REFRESH_MS = 5 * 60 * 1000
const DAY_MS = 86400000

export function useFundingHistory({ venue, symbol, fromMS, on }) {
  const [events, setEvents] = useState(null)
  // By day, so a chart loading older bars asks again only when it has
  // crossed into a day the last answer did not reach.
  const day = isFinite(fromMS) && fromMS > 0 ? Math.floor(fromMS / DAY_MS) - 1 : 0

  useEffect(() => {
    if (!on || !symbol || !day) {
      setEvents(null)
      return undefined
    }
    let alive = true
    const load = async () => {
      try {
        const q = new URLSearchParams({ symbol, start: String(day * DAY_MS) })
        if (venue) q.set('venue', venue)
        const r = await fetch(`/api/funding-history?${q}`)
        if (!r.ok) throw new Error(String(r.status))
        const body = await r.json()
        if (alive) setEvents(Array.isArray(body.events) ? body.events : [])
      } catch {
        // Nothing drawn rather than a stale or partial history.
        if (alive) setEvents(null)
      }
    }
    load()
    const t = setInterval(load, REFRESH_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [on, venue, symbol, day])

  return events
}

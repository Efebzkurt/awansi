import { useEffect, useMemo, useRef } from 'react'
import { mkey } from '../../features/market/keys.js'
import { reportStale } from '../../features/market/staleness.js'

/**
 * The worst venue reading on screen, and the report of it going stale.
 *
 * The market travels with the reading: "Stale 47s" with no name on it is the
 * one thing a log cannot act on.
 *
 * What this tab saw when it went stale is written down where somebody can read
 * it after the fact. The badge says "Stale 41s" for two faults with two
 * different fixes, our own socket quiet or the venue feed old, and a refresh
 * cures both and takes the evidence with it. So each episode is reported once,
 * to the console because the socket may be the broken half, and to the daemon
 * so it lands in the production log beside the daemon's own account of the
 * same minute. The decision is in features/market/staleness.js; this is the
 * wiring.
 *
 * Returns the worst status, or null.
 */
export function useStaleReport({ panes, statusBySym, venueRef, online, silentMs, send }) {
  const worst = useMemo(() => {
    const list = panes
      .map((p) => {
        const market = mkey(venueRef.current, p.symbol)
        return { market, status: statusBySym[market] }
      })
      .filter((e) => e.status)
    if (!list.length) return null
    return list.find((e) => e.status.stale) || list.find((e) => !e.status.connected) || list[0]
  }, [panes, statusBySym, venueRef])

  const staleRef = useRef(null)
  const notesRef = useRef([])
  useEffect(() => {
    const { episode, note } = reportStale(staleRef.current, {
      online,
      silentMs,
      status: worst?.status || null,
      market: worst?.market || '',
      atMs: Date.now(),
    })
    staleRef.current = episode
    if (note) {
      console.warn(`[terminal] ${note}`)
      // Kept rather than sent and lost: a note about a socket that is not
      // carrying anything cannot go out on that socket. It goes with the next
      // one that works, which is the reconnect a few seconds later.
      notesRef.current = [...notesRef.current.slice(-19), note]
    }
    if (!online || !notesRef.current.length) return
    for (const n of notesRef.current) send({ t: 'note', note: n })
    notesRef.current = []
  }, [online, silentMs, worst, send])

  return worst?.status || null
}

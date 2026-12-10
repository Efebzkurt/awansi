// One socket to Hyperliquid per connected account, for as long as the daemon
// says where to read it. See stream.js.
//
// And what happens when that socket cannot be had: a network that refuses
// websockets, a proxy, Hyperliquid's socket down while its REST is up. The
// account is not left blank. After a short wait the tab reads the account over
// Hyperliquid's REST every ten seconds instead, from its own IP; and if that
// is refused too, from the daemon, which can always read it because it is
// where the orders are sent from. The header says which, through the stream
// state's note.

import { useEffect, useRef } from 'react'
import { openAccount, readOnce } from './stream.js'
import { fetchPositions } from '../../../shared/api/account.js'

// How long a socket gets to connect before the tab reads the account another
// way, and how often it reads it then.
export const FALLBACK_AFTER_MS = 20_000
export const FALLBACK_EVERY_MS = 10_000

const POLLED_NOTE = 'live account updates from Hyperliquid are not reaching this browser; ' +
  'the figures are read every ten seconds instead'

/**
 * @param sources the daemon's account_source frames, by venue.
 * @param onFrame the account hook's frame handler.
 */
export function useHyperliquidAccount(sources, onFrame) {
  const frameRef = useRef(onFrame)
  useEffect(() => { frameRef.current = onFrame }, [onFrame])

  // A stable string of what to connect to, so a frame that says the same
  // thing again does not tear a working socket down.
  const key = JSON.stringify(Object.values(sources || {}).map((s) => [s.venue, s.address, s.ws_url, s.dexes]))

  useEffect(() => {
    const list = Object.values(sources || {}).filter((s) => s?.address && s?.ws_url)
    if (!list.length) return undefined
    const emit = (m) => frameRef.current?.(m)
    const stops = list.map((src) => {
      const acct = openAccount(src, emit)
      let polling = null
      const poll = async () => {
        if (acct.live()) {
          clearInterval(polling)
          polling = null
          return
        }
        try {
          await readOnce(src, emit)
        } catch {
          // Hyperliquid refused this browser outright. The daemon reads it.
          try {
            const r = await fetchPositions(src.venue)
            if (r.ok) {
              const j = await r.json()
              if (j.balance) emit({ venue: src.venue, t: 'balance', balance: j.balance })
              for (const p of j.positions || []) emit({ venue: src.venue, t: 'position', symbol: p.symbol, position: p })
            }
          } catch {
            // Nothing to show for it; the next round tries again.
          }
        }
        emit({ venue: src.venue, t: 'account',
          account: { venue: src.venue, connected: false, stale: false, age_ms: 0, resyncs: 0, note: POLLED_NOTE } })
      }
      const watch = setInterval(() => {
        if (!acct.live() && !polling) {
          poll()
          polling = setInterval(poll, FALLBACK_EVERY_MS)
        }
      }, FALLBACK_AFTER_MS)
      return () => {
        clearInterval(watch)
        if (polling) clearInterval(polling)
        acct.close()
      }
    })
    return () => { for (const stop of stops) stop() }
    // key stands for sources.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

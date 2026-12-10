import { useEffect, useRef } from 'react'
import { stopPastLimit, stopPastLimitToast } from './challenge.js'

/**
 * A pop-up when a stop on a Propr challenge is one the account never reaches.
 *
 * A stop that loses more than the challenge has left is not a stop: the daily
 * limit or the max drawdown ends the challenge first, at a price nearer the
 * entry. Said once for each stop where it stands, so the stop dragged further
 * out says it again with the new figures, and a stop that stays put does not
 * repeat itself every time the balance ticks. A stop brought back inside the
 * room clears it, so crossing out again is said again.
 *
 * `positions` is what the charts draw, one per market: { symbol, side,
 * entry, sl, qty }. `dpFor` gives a market's price decimals.
 */
export function useStopPastLimit(room, positions, toast, dpFor) {
  const said = useRef(new Map())
  useEffect(() => {
    const past = new Set()
    for (const p of positions) {
      const hit = stopPastLimit(room, p)
      if (!hit) continue
      past.add(p.symbol)
      const key = `${p.side}|${p.entry}|${p.sl}|${p.qty}`
      if (said.current.get(p.symbol) === key) continue
      said.current.set(p.symbol, key)
      toast(stopPastLimitToast(p.symbol, hit, dpFor?.(p.symbol)))
    }
    for (const s of [...said.current.keys()]) if (!past.has(s)) said.current.delete(s)
  }, [room, positions, toast, dpFor])
}

import { useCallback, useEffect } from 'react'
import { useStored } from '../../shared/lib/useStored.js'

const LEV_KEY = 'tb.leverage.v1'
const LEV_CHOICE_KEY = 'tb.leverage-by-pair.v1'

/**
 * The multiplier, per pair, the way the venue keeps it.
 *
 * There is no account-wide leverage: every pair carries its own, and
 * changing BTCUSDT leaves ETHUSDT where it was. So the ticket shows the
 * charted pair's figure, read from the exchange once a key is connected
 * (account.leverages), and a change made in the dialog is written back to
 * the exchange for that pair when the dialog closes. See saveLeverage.
 *
 * `levChoice` is what this browser holds per venue and pair: the value being
 * dragged before it is saved, and on a pair the exchange has not reported,
 * the last one picked there. Remembered across reloads, because leverage is
 * not a view setting, it is how far a move has to go to take the margin, and
 * a refresh that silently changes it changes the risk of the next order.
 * `levDefault` is the last value picked on any pair, for a pair nothing is
 * known about yet.
 *
 * The size beside it is deliberately not kept. It is the one number that
 * should be chosen for the trade in front of you, and a box that already
 * holds yesterday's figure is a fast L and a click away from sending a size
 * nobody picked today.
 */
// `ceiling` is the most the charted market allows, 0 where it is not known.
// The figure shown never exceeds it: a choice carried over from another
// market, 20x from XRP on a market capped at 10x, made every order from the
// ticket a refusal for a setting nobody picked on this market.
//
// `activeSymbol` is the ticket's pair, the one the dialog sets. `other` is the
// pair of the chart an armed entry is aimed at, which can be another one: the
// ticket keeps its own pair. That pair's setting is asked for as well, and
// leverageOf reads any pair's figure by the same rule, for the chart's orders.
export function useLeverage(account, activeSymbol, ceiling = 0, other = '') {
  const [levDefault, setLevDefault] = useStored(LEV_KEY, (s) => {
    const n = Number(s)
    return Number.isInteger(n) && n >= 1 && n <= 125 ? n : 10
  })
  const [levChoice, setLevChoice] = useStored(LEV_CHOICE_KEY, (s) => {
    const all = JSON.parse(s || '{}')
    return all && typeof all === 'object' ? all : {}
  }, JSON.stringify)

  // The charted pair's leverage: what is being picked in this browser, else
  // what the exchange has the pair set to, else the last value picked anywhere.
  const levKey = `${account.venue}:${activeSymbol}`
  const venueLev = account.leverages?.[activeSymbol]
  const wanted = levChoice[levKey] ?? venueLev ?? levDefault
  const leverage = ceiling > 0 ? Math.min(wanted, ceiling) : wanted
  // Any pair's figure, by the same rule, under that pair's own ceiling.
  const leverageOf = useCallback((sym, ceil = 0) => {
    const want = levChoice[`${account.venue}:${sym}`] ?? account.leverages?.[sym] ?? levDefault
    return ceil > 0 ? Math.min(want, ceil) : want
  }, [levChoice, account.venue, account.leverages, levDefault])
  const setLeverage = useCallback((v) => {
    setLevChoice((prev) => (prev[levKey] === v ? prev : { ...prev, [levKey]: v }))
  }, [levKey, setLevChoice])

  // The charted pair's setting, asked of the exchange when it has not said.
  // Until it has, a leverage picked here stays in this browser and the margin
  // mode control is not drawn. See readSetting.
  const settled = venueLev > 0 && Boolean(account.marginTypes?.[activeSymbol])
  const { readSetting } = account
  useEffect(() => {
    if (!settled && activeSymbol) readSetting?.(activeSymbol)
  }, [settled, readSetting, activeSymbol])
  const otherSettled = account.leverages?.[other] > 0 && Boolean(account.marginTypes?.[other])
  useEffect(() => {
    if (!otherSettled && other && other !== activeSymbol) readSetting?.(other)
  }, [otherSettled, readSetting, other, activeSymbol])

  // The exchange's figure wins wherever there is one. A choice held for a pair
  // the exchange has now reported, from before a key was connected, would
  // otherwise go on overriding a setting somebody may have changed since in
  // Hyperliquid's own app.
  useEffect(() => {
    const known = account.leverages || {}
    setLevChoice((prev) => {
      let next = prev
      for (const k of Object.keys(prev)) {
        const sep = k.indexOf(':')
        if (k.slice(0, sep) === account.venue && known[k.slice(sep + 1)] > 0) {
          if (next === prev) next = { ...prev }
          delete next[k]
        }
      }
      return next
    })
  }, [account.leverages, account.venue, setLevChoice])

  // Writes the pair's leverage to the exchange when the dialog closes.
  //
  // On close rather than on every step of the drag: a signed request per pixel of track is a rate limit
  // reached by somebody looking for 20x. Where the exchange has not reported
  // this pair, signed out or no key, the choice stays in this browser and the
  // order sets it on the pair when it is sent. A refusal puts the pair back
  // where the exchange has it, and says why.
  const saveLeverage = useCallback(async (v) => {
    setLevDefault(v)
    if (!(venueLev > 0)) return
    const settle = () => setLevChoice((prev) => {
      if (!(levKey in prev)) return prev
      const next = { ...prev }
      delete next[levKey]
      return next
    })
    if (v === venueLev) { settle(); return }
    try {
      await account.setLeverage(account.venue, activeSymbol, v)
    } catch (e) {
      account.toast({ kind: 'error', title: 'Leverage Not Changed', detail: String(e?.message || e) })
    } finally {
      settle()
    }
  }, [account, activeSymbol, levKey, venueLev, setLevDefault, setLevChoice])

  return { leverage, setLeverage, saveLeverage, leverageOf }
}

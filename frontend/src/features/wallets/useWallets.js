// The followed wallets, read from Hyperliquid by this tab.
//
// One REST read per wallet, clearinghouseState, every POLL_MS while the tab
// is in view: weight 2 each against the tab's own IP, so a full list of
// twelve is 144 of the 1200 a minute Hyperliquid allows an IP, and nothing
// against the daemon's. Polled rather than streamed because Hyperliquid
// allows an IP ten streamed accounts, and the reader's own account is
// already one of them in this tab.
//
// Always mainnet: these are other people's real accounts, whichever network
// the daemon trades on.
//
// The rest of the account is read on a slower round, every SPOT_MS: what it
// keeps on spot, and Hyperliquid's own total for it (see equityOf), which
// move when its owner moves money rather than with every tick. Per wallet a
// spotClearinghouseState (weight 2) and a portfolio (weight 20), and one
// price list for all of them (spotMetaAndAssetCtxs, weight 20): twelve
// wallets add 142 a minute. The account's mode, which says whether its spot
// is its perps' margin, is asked once per wallet (userAbstraction) and kept
// for the session.

import { useEffect, useMemo, useRef, useState } from 'react'
import { spotPrices, spotWorth, summarize, totalOf } from './wallets.js'

export const INFO_URL = 'https://api.hyperliquid.xyz/info'
export const POLL_MS = 10_000
export const SPOT_MS = 120_000

/** One question to Hyperliquid's public info endpoint. */
export async function info(body, fetchFn = globalThis.fetch) {
  const r = await fetchFn(INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`Hyperliquid answered ${r.status}`)
  return r.json()
}

/** One account's main perpetuals state, from Hyperliquid's public info endpoint. */
export function readState(address, fetchFn = globalThis.fetch) {
  return info({ type: 'clearinghouseState', user: address }, fetchFn)
}

/**
 * What each address holds beyond its perps, for one round:
 * `{ [address]: { value, usdc, mode, total } }`, its spot's worth and USDC,
 * its account mode, and Hyperliquid's total for the whole account. `modes`
 * is the account modes already known, filled in here for any address asked
 * for the first time. An address whose read failed is missing, and keeps
 * what the last round said.
 */
export async function readSpot(addresses, modes, fetchFn = globalThis.fetch) {
  const prices = spotPrices(await info({ type: 'spotMetaAndAssetCtxs' }, fetchFn))
  const out = {}
  await Promise.all(addresses.map(async (a) => {
    try {
      if (!(a in modes)) {
        const mode = await info({ type: 'userAbstraction', user: a }, fetchFn).catch(() => '')
        modes[a] = typeof mode === 'string' ? mode : ''
      }
      const [st, portfolio] = await Promise.all([
        info({ type: 'spotClearinghouseState', user: a }, fetchFn),
        info({ type: 'portfolio', user: a }, fetchFn).catch(() => null),
      ])
      out[a] = { ...spotWorth(st, prices), mode: modes[a], total: totalOf(portfolio) }
    } catch {
      // Left as it was: a missed minute of spot is not worth a red line.
    }
  }))
  return out
}

/**
 * What each followed wallet holds, by address:
 * `{ summary, at, error, spot }`, where `summary` is wallets.summarize of the
 * last answer and `error` says why the latest read failed, the last good
 * summary kept beside it, and `spot` is readSpot's for it once read. An
 * address not read yet is missing.
 *
 * @param {string[]} addresses
 */
export function useWallets(addresses, {
  read = readState, every = POLL_MS, spot = readSpot, spotEvery = SPOT_MS,
} = {}) {
  const [byAddress, setByAddress] = useState({})
  const [spotBy, setSpotBy] = useState({})
  const readRef = useRef(read)
  readRef.current = read
  const spotRef = useRef(spot)
  spotRef.current = spot
  const modes = useRef({})
  const key = addresses.join(',')

  useEffect(() => {
    const list = key ? key.split(',') : []
    if (!list.length) return undefined
    let alive = true
    let busy = false
    const round = async () => {
      if (busy || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
      busy = true
      const got = await spotRef.current(list, modes.current).catch(() => ({}))
      busy = false
      if (alive) setSpotBy((prev) => ({ ...prev, ...got }))
    }
    round()
    const t = setInterval(round, spotEvery)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [key, spotEvery])

  useEffect(() => {
    const list = key ? key.split(',') : []
    if (!list.length) return undefined
    let alive = true
    let busy = false
    const round = async () => {
      if (busy || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
      busy = true
      const got = await Promise.all(list.map((a) => readRef.current(a).then(
        (state) => [a, { summary: summarize(state), at: Date.now() }],
        (err) => [a, { error: String(err?.message || err || 'could not be read') }],
      )))
      busy = false
      if (!alive) return
      setByAddress((prev) => {
        const next = {}
        for (const [a, r] of got) next[a] = r.error ? { ...prev[a], error: r.error } : r
        return next
      })
    }
    round()
    const t = setInterval(round, every)
    // Back in view, read at once rather than up to a round late.
    const back = () => { if (document.visibilityState === 'visible') round() }
    document.addEventListener('visibilitychange', back)
    return () => {
      alive = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', back)
    }
  }, [key, every])

  return useMemo(() => {
    const out = {}
    for (const a of key ? key.split(',') : []) {
      if (!byAddress[a] && !spotBy[a]) continue
      out[a] = { ...byAddress[a], ...(spotBy[a] ? { spot: spotBy[a] } : {}) }
    }
    return out
  }, [key, byAddress, spotBy])
}

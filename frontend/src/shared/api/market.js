// What the public market endpoints answer: the symbol list and the first-run
// watchlist. Both follow the signed-in user's selected exchange.

import { quoteOf } from '../lib/symbol.js'
import { authFetch } from './session.js'

// The symbol list, fetched once per exchange rather than once per pane.
//
// Four panes each asking for exchangeInfo would be four copies of the same
// several hundred instruments, so the promise is shared: whoever asks first
// starts the request and everyone else waits on it.
//
// Per exchange, because the lists differ: Hyperliquid's are USDC contracts with
// ticks of their own, and a page that cached the list it loaded with went on
// sizing and rounding against the previous exchange's after a switch.
const symbolsPromise = new Map()

export function loadSymbols(venue = '') {
  const key = String(venue || '')
  if (!symbolsPromise.has(key)) {
    // authFetch so a list asked for without a venue follows the signed-in
    // user's selected exchange: the server reads it from the token.
    const url = key ? `/api/symbols?venue=${encodeURIComponent(key)}` : '/api/symbols'
    symbolsPromise.set(key, authFetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`symbols: ${r.status}`)
        return r.json()
      })
      .then((j) => j.symbols || [])
      .catch((e) => {
        // Do not cache a failure, the next pane to open should retry rather
        // than inherit an empty list forever.
        symbolsPromise.delete(key)
        throw e
      }))
  }
  return symbolsPromise.get(key)
}


/** The top coins by market cap that this venue lists, for a first run. */
export function loadSeed() {
  return authFetch('/api/watchlist/seed')
    .then((r) => {
      if (!r.ok) throw new Error(`seed: ${r.status}`)
      return r.json()
    })
    .then((j) => (j.symbols || []).map((s) => ({
      symbol: s.symbol, base: s.base, quote: quoteOf(s.symbol), name: s.name,
    })))
}

/**
 * The 24h summary for every market on a venue: symbol, last, change_pct and
 * turnover. Public, so the landing page can show live prices to a visitor who
 * has not signed in.
 */
export function loadTickers(venue = 'hyperliquid') {
  return fetch(`/api/tickers?venue=${encodeURIComponent(venue)}`)
    .then((r) => {
      if (!r.ok) throw new Error(`tickers: ${r.status}`)
      return r.json()
    })
    .then((j) => j.tickers || [])
}

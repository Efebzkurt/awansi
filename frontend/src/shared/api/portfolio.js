// The profile's value and profit history. See internal/server/portfolio.go.

import { authFetch } from './session.js'

/**
 * Every window at once, keyed day, week, month and all, each with `value` and
 * `pnl` series of [ms, "amount"] pairs. An account with no wallet yet answers
 * with no windows at all. `venue` picks the exchange; Hyperliquid's without.
 */
export async function fetchPortfolio(venue = '') {
  const q = venue && venue !== 'hyperliquid' ? `?venue=${encodeURIComponent(venue)}` : ''
  const r = await authFetch(`/api/portfolio${q}`)
  if (!r.ok) {
    let msg = 'Your profit history could not be loaded. Please try again in a moment.'
    try {
      const j = await r.json()
      if (j?.error) msg = j.error
    } catch { /* not JSON, keep the sentence above */ }
    throw new Error(msg)
  }
  return r.json()
}

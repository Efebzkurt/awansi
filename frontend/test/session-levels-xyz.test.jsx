import { describe, it, expect, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

// The candles each request asked for, by symbol, so what the hook fetched is
// visible without a network.
const asked = []
vi.mock('../src/features/market/ws.ts', () => ({
  fetchCandles: (tf, n, symbol, venue) => {
    asked.push({ tf, symbol, venue })
    return Promise.resolve({ bars: [], step_ms: 86400000 })
  },
}))

const { useSessionLevels } = await import('../src/features/market/priorday.js')

describe('session levels for a market on a builder exchange', () => {
  // The key is venue:symbol, and an xyz symbol has a colon of its own. Split
  // on every colon, hyperliquid:XYZ:TSLAUSDC asked for the candles of "XYZ",
  // and the prior day's levels on a Tesla chart were nobody's.
  it('ask for the candles of the whole symbol', async () => {
    asked.length = 0
    renderHook(() => useSessionLevels([{ venue: 'hyperliquid', symbol: 'XYZ:TSLAUSDC' }]))
    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    for (const a of asked) {
      expect(a.symbol).toBe('XYZ:TSLAUSDC')
      expect(a.venue).toBe('hyperliquid')
    }
  })
})

import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

// The socket handler is the one thing under test, so the socket is a stub that
// hands it over, and nothing is fetched.
let deliver = null
vi.mock('../src/features/market/ws.ts', () => ({
  useTerminal: (onMessage) => {
    deliver = onMessage
    return { online: true, silentMs: 0, send: () => {} }
  },
  fetchCandles: () => new Promise(() => {}),
}))
vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => new Promise(() => {}),
}))
vi.mock('../src/shared/api/session.js', () => ({ authFrame: async () => ({ token: '' }), studioPreview: () => false }))

const { useSeries } = await import('../src/features/market/useSeries.js')

const accountOn = (venue) => ({ venue, positions: [], bindSocket: () => {}, onMessage: () => {} })

describe('frames from the exchange the terminal was switched to', () => {
  // The account's venue is '' until it has loaded, and the socket handler is
  // built once. It named its panes by the venue it was built with, so every
  // Hyperliquid frame was taken for another exchange's: a range chart there
  // never drew, and no chart there took a live candle.
  it('reach the pane after the venue changes under the handler', () => {
    const panes = [{ id: 'a', symbol: 'ZECUSDC', tf: '200r' }]
    const venueRef = { current: 'hyperliquid' }
    const accountRef = { current: accountOn('') }
    const { result, rerender } = renderHook(
      ({ account }) => useSeries({ account, accountRef, panes, watch: [], tokenEpoch: 0, venueRef, setBuild: () => {} }),
      { initialProps: { account: accountOn('') } },
    )

    venueRef.current = 'hyperliquid'
    accountRef.current = accountOn('hyperliquid')
    rerender({ account: accountOn('hyperliquid') })

    const bar = (t, o) => ({ t, o, h: o + 20, l: o, c: o + 20, v: 1, q: o })
    act(() => {
      deliver({
        t: 'snapshot', venue: 'hyperliquid', symbol: 'ZECUSDC', interval: '200r',
        bars: [bar(1, 1380), bar(2, 1400)],
      })
    })
    expect(result.current.store.get('series').a?.n).toBe(2)
  })
})

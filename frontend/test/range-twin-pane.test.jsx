import { describe, it, expect, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

// A second range chart on a market and span another chart already shows.
//
// A range chart's history comes once, in the snapshot the daemon sends when a
// feed is first opened. A second chart on the same feed adds nothing to the
// subscriptions, so nothing is sent for it, and it drew the live prints alone:
// one candle. Found on the desk with BTCUSDC at $100 on two charts, while $200,
// $400 and $1000 beside it, each a feed of its own, came up full.

const bar = (seq) => ({ t: seq * 1000, o: 100, h: 101, l: 99, c: 100, v: 1, q: 100, n: 1, seq, partial: false })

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

const account = { venue: 'hyperliquid', positions: [], bindSocket: () => {}, onMessage: () => {} }
const range = (id) => ({ id, symbol: 'BTCUSDC', tf: '100r' })

describe('a second range chart on the same feed', () => {
  it('opens on the bars the first one already has', async () => {
    const { result, rerender } = renderHook(({ panes }) => useSeries({
      account, accountRef: { current: account }, panes, watch: [], tokenEpoch: 0,
      venueRef: { current: 'hyperliquid' }, setBuild: () => {},
    }), { initialProps: { panes: [range('a')] } })
    const series = (id) => result.current.store.get('series')[id]

    await waitFor(() => expect(series('a')).toBeTruthy())
    act(() => deliver({
      t: 'snapshot', venue: 'hyperliquid', symbol: 'BTCUSDC', interval: '100r',
      bars: Array.from({ length: 50 }, (_, k) => bar(k + 1)),
    }))
    await waitFor(() => expect(series('a').n).toBe(50))

    // The second chart. No snapshot follows: the feed is already open.
    rerender({ panes: [range('a'), range('b')] })
    await waitFor(() => expect(series('b')).toBeTruthy())
    expect(series('b').n).toBe(50)

    // And both carry on from the live prints.
    act(() => deliver({
      t: 'candle', venue: 'hyperliquid', symbol: 'BTCUSDC', interval: '100r',
      bar: bar(51), final: false,
    }))
    await waitFor(() => expect(series('b').n).toBe(51))
    expect(series('a').n).toBe(51)
  })
})

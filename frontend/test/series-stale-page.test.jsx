import { describe, it, expect, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

// An older page asked for against one series is not written onto another.
//
// The chart pages back by asking for the bars before its first one. When its
// history is fetched again while a page is in flight, a reconnect or a hole,
// the series it lands on starts somewhere else, and prepend took any page
// older than the first bar: the page went in a few days to the left and the
// days between were filled flat at the last close. Found on a live
// chart, BTCUSDC 5m flat from 3 to 8 October with real candles on
// both sides.

const STEP = 60_000
const bar = (i) => ({ t: i * STEP, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1, q: 100 + i, n: 1, partial: false })
const bars = (from, to) => Array.from({ length: to - from }, (_, k) => bar(from + k))

let deliver = null
const opens = [] // histories the opening loads answer with, in turn
const older = [] // { end, resolve } for each page asked for
vi.mock('../src/features/market/ws.ts', () => ({
  useTerminal: (onMessage) => {
    deliver = onMessage
    return { online: true, silentMs: 0, send: () => {} }
  },
  fetchCandles: (tf, limit, symbol, venue, end) => {
    if (end) return new Promise((resolve) => older.push({ end, resolve }))
    return Promise.resolve({ symbol, step_ms: STEP, bars: opens.shift() })
  },
}))
vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => new Promise(() => {}),
}))
vi.mock('../src/shared/api/session.js', () => ({ authFrame: async () => ({ token: '' }), studioPreview: () => false }))

const { useSeries } = await import('../src/features/market/useSeries.js')

const account = { venue: 'hyperliquid', positions: [], bindSocket: () => {}, onMessage: () => {} }
const panes = [{ id: 'a', symbol: 'BTCUSDC', tf: '1m' }]

describe('a page of older history', () => {
  it('is dropped when the chart was reloaded while it was in flight', async () => {
    opens.push(bars(100, 110), bars(120, 141))
    const { result } = renderHook(() => useSeries({
      account, accountRef: { current: account }, panes, watch: [], tokenEpoch: 0,
      venueRef: { current: 'hyperliquid' }, setBuild: () => {},
    }))
    const series = () => result.current.store.get('series').a

    await waitFor(() => expect(series()?.t0).toBe(100 * STEP))
    // Panned to the left edge, as the chart asks.
    act(() => result.current.loadOlder('a'))
    await waitFor(() => expect(older.length).toBe(1))
    expect(older[0].end).toBe(100 * STEP)

    // A hole, and the history is fetched again, starting at bar 120.
    act(() => deliver({
      t: 'candle', venue: 'hyperliquid', symbol: 'BTCUSDC', interval: '1m',
      bar: bar(140), final: false,
    }))
    await waitFor(() => expect(series()?.t0).toBe(120 * STEP))
    act(() => result.current.loadOlder('a'))
    await waitFor(() => expect(older.length).toBe(2))

    // The page asked for before bar 100 arrives late. Written onto a series
    // starting at 120, bars 100 to 119 would be filled flat.
    await act(async () => older[0].resolve({ symbol: 'BTCUSDC', step_ms: STEP, bars: bars(90, 101) }))
    expect(series().t0).toBe(120 * STEP)

    // The page asked for against this series goes in where it belongs.
    await act(async () => older[1].resolve({ symbol: 'BTCUSDC', step_ms: STEP, bars: bars(110, 121) }))
    expect(series().t0).toBe(110 * STEP)
    expect(series().close[0]).toBe(bar(110).c)
  })
})

import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

// A live candle that lands bars past the newest one on the chart is a hole:
// the candles between never arrived, and applyBar fills them flat at the last
// close. Found on a live chart: a tab left in the background came back
// to a long flat run of doji with VWAP level across it, and nothing repaired
// it, because the socket never dropped and no feed reported a gap. The hole
// itself is the signal, so the chart asks for its history again.

const STEP = 60_000
const bar = (t, o) => ({ t, o, h: o + 1, l: o - 1, c: o, v: 1, q: o, n: 1, partial: false })

let deliver = null
// Opening loads only, the ones with no end time. Paging back passes one and is
// not what this is about.
const opens = []
vi.mock('../src/features/market/ws.ts', () => ({
  useTerminal: (onMessage) => {
    deliver = onMessage
    return { online: true, silentMs: 0, send: () => {} }
  },
  fetchCandles: (tf, limit, symbol, venue, end) => {
    if (end) return new Promise(() => {})
    opens.push(symbol)
    // Each load answers with history running up to the bar after the last
    // one it answered, so a refetch is visibly a different series.
    const n = 10 + (opens.length - 1) * 30
    return Promise.resolve({
      symbol, step_ms: STEP,
      bars: Array.from({ length: n }, (_, i) => bar(i * STEP, 100 + i)),
    })
  },
}))
vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => new Promise(() => {}),
}))
vi.mock('../src/shared/api/session.js', () => ({ authFrame: async () => ({ token: '' }), studioPreview: () => false }))

const { useSeries } = await import('../src/features/market/useSeries.js')

const account = { venue: 'hyperliquid', positions: [], bindSocket: () => {}, onMessage: () => {} }

function chart() {
  const panes = [{ id: 'a', symbol: 'BTCUSDC', tf: '1m' }]
  return renderHook(() => useSeries({
    account, accountRef: { current: account }, panes, watch: [], tokenEpoch: 0,
    venueRef: { current: 'hyperliquid' }, setBuild: () => {},
  }))
}

const live = (i, final = true) => ({
  t: 'candle', venue: 'hyperliquid', symbol: 'BTCUSDC', interval: '1m',
  bar: bar(i * STEP, 200), final,
})

afterEach(() => { opens.length = 0 })

describe('a live candle after a hole', () => {
  it('fetches the history again', async () => {
    const { result } = chart()
    await waitFor(() => expect(result.current.store.get('series').a?.n).toBe(10))

    // Bars 10 to 29 never arrived.
    act(() => deliver(live(30, false)))
    await waitFor(() => expect(opens.length).toBe(2))
    await waitFor(() => expect(result.current.store.get('series').a?.n).toBe(40))
  })

  it('does not when the candle is the next one, or the one forming', async () => {
    const { result } = chart()
    await waitFor(() => expect(result.current.store.get('series').a?.n).toBe(10))

    act(() => deliver(live(9, false)))
    act(() => deliver(live(9)))
    act(() => deliver(live(10, false)))
    await new Promise((r) => setTimeout(r, 50))
    expect(opens.length).toBe(1)
  })

  it('asks once for a burst of them, not once a frame', async () => {
    const { result } = chart()
    await waitFor(() => expect(result.current.store.get('series').a?.n).toBe(10))

    act(() => {
      deliver(live(30, false))
      deliver(live(30, false))
      deliver(live(31, false))
    })
    await waitFor(() => expect(opens.length).toBe(2))
    await new Promise((r) => setTimeout(r, 50))
    expect(opens.length).toBe(2)
  })
})

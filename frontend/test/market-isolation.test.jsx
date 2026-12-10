import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

// The terminal pinned a core while it sat there. Every frame the market sent,
// a book, a quote, a print, a candle, a status, landed in useState inside
// useSeries, and App calls useSeries, so every frame re-rendered App and the
// whole desk under it: the charts, the ticket, the watchlist, the blotter and
// every row of the tape, for one frame that changed one of them. Frames came in
// faster than that render finished.
//
// They land in the market store now, and the widget that draws one subscribes
// to it. What is pinned here is the half of that the eye cannot check: the
// component calling useSeries does not render at all while the market moves,
// and moving the state out of React asked the venue for nothing more. The
// history loader and the repair that refetches a chart after a hole read that
// state, and a slip in either is a chart fetching its thousand bars again and
// again, which is the daemon's Hyperliquid budget spent on nothing.

const STEP = 60_000
const bar = (t, o) => ({ t, o, h: o + 1, l: o - 1, c: o, v: 1, q: o, n: 1, partial: false })

let deliver = null
let sent = []
// The opening loads, the ones with no end time; paging back is not counted.
const opens = []
vi.mock('../src/features/market/ws.ts', () => ({
  useTerminal: (onMessage) => {
    deliver = onMessage
    return { online: true, silentMs: 0, send: (m) => sent.push(m) }
  },
  fetchCandles: (tf, limit, symbol, venue, end) => {
    if (end) return new Promise(() => {})
    opens.push(symbol)
    return Promise.resolve({
      symbol, step_ms: STEP,
      bars: Array.from({ length: 10 }, (_, i) => bar(i * STEP, 100 + i)),
    })
  },
}))
vi.mock('../src/shared/api/market.js', () => ({ loadSymbols: () => new Promise(() => {}) }))
vi.mock('../src/shared/api/session.js', () => ({ authFrame: async () => ({ token: '' }), studioPreview: () => false }))

const { useSeries } = await import('../src/features/market/useSeries.js')

const V = 'hyperliquid'
const account = { venue: V, positions: [], bindSocket: () => {}, onMessage: () => {} }
const panes = [{ id: 'a', symbol: 'BTCUSDC', tf: '1m' }]

// useSeries the way App calls it, counting how often the caller renders. The
// trades and funding widgets are on the desk, so their frames are wanted.
function desk() {
  let renders = 0
  const hook = renderHook(() => {
    renders++
    return useSeries({
      account, accountRef: { current: account }, panes, bookSymbol: 'BTCUSDC', watch: [],
      tokenEpoch: 0, venueRef: { current: V }, setBuild: () => {},
      tapeSymbol: 'BTCUSDC', fundingSymbol: 'BTCUSDC',
    })
  })
  return { ...hook, renders: () => renders }
}

// The frames a busy market sends, every kind the socket carries for the
// widgets, the i-th of each.
const frames = (i) => [
  { t: 'book', venue: V, symbol: 'BTCUSDC', bids: [[100 + i, 1]], asks: [[101 + i, 1]] },
  { t: 'quote', venue: V, symbol: 'BTCUSDC', quote: { bid: 100 + i, ask: 101 + i } },
  { t: 'funding', venue: V, symbol: 'BTCUSDC', funding: { rate: 0.0001, mark: 100 + i } },
  { t: 'marks', venue: V, marks: [{ symbol: 'ETHUSDC', mark: 2000 + i }] },
  { t: 'trades', venue: V, symbol: 'BTCUSDC', trades: [{ seq: i + 1, price: 100, qty: 1, side: 'buy', at_ms: i }] },
  { t: 'status', venue: V, symbol: 'BTCUSDC', status: { connected: true, gap: false, age_ms: i } },
  { t: 'tickers', tickers: [{ symbol: 'BTCUSDC', last: 100 + i, change: 0, change_pct: 0 }] },
  { t: 'candle', venue: V, symbol: 'BTCUSDC', interval: '1m', bar: bar(9 * STEP, 100 + i), final: false },
]

afterEach(() => { opens.length = 0; sent = [] })

describe("the market's frames", () => {
  it('do not re-render the component that calls useSeries', async () => {
    const { result, renders } = desk()
    // The chart's history loaded, and the effects that follow it settled.
    await waitFor(() => expect(opens).toHaveLength(1))
    await act(() => new Promise((r) => setTimeout(r, 30)))
    const before = renders()

    await act(async () => {
      for (let i = 0; i < 100; i++) for (const f of frames(i)) deliver(f)
      // Whatever a frame of the browser would do with them.
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(renders() - before).toBe(0)

    // And every one of them landed, where the widgets read it.
    const store = result.current.store
    store.flush()
    const key = `${V}:BTCUSDC`
    expect(store.get('books')[key].bids).toEqual([[199, 1]])
    expect(store.get('quotes')[key].bid).toBe(199)
    expect(store.get('funding')[key].mark).toBe(199)
    expect(store.get('funding')[`${V}:ETHUSDC`].mark).toBe(2099)
    expect(store.get('tape').prints).toHaveLength(100)
    expect(store.get('tape').prints[0].seq).toBe(100)
    expect(store.get('status')[key].age_ms).toBe(99)
    expect(store.get('tickers').BTCUSDC.last).toBe(199)
    expect(store.get('series').a.close[9]).toBe(199)
  })

  it('fetch no history while a chart streams normally', async () => {
    desk()
    await waitFor(() => expect(opens).toHaveLength(1))
    await act(async () => {
      for (let i = 0; i < 50; i++) {
        deliver({ t: 'candle', venue: V, symbol: 'BTCUSDC', interval: '1m', bar: bar(9 * STEP, 100 + i), final: false })
      }
      deliver({ t: 'candle', venue: V, symbol: 'BTCUSDC', interval: '1m', bar: bar(9 * STEP, 150), final: true })
      deliver({ t: 'candle', venue: V, symbol: 'BTCUSDC', interval: '1m', bar: bar(10 * STEP, 150), final: false })
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(opens).toHaveLength(1)
  })
})

describe('the status frames', () => {
  // The repair used to run on a render of App, after statusBySym changed. It
  // runs off the store now, when a status frame lands. Running it on every
  // frame rather than on the change it is looking for would fetch every chart
  // again once a second, for as long as the tab is open.
  it('fetch nothing while they say nothing has changed', async () => {
    const { result } = desk()
    await waitFor(() => expect(opens).toHaveLength(1))
    await act(async () => {
      for (let i = 0; i < 60; i++) {
        deliver({ t: 'status', venue: V, symbol: 'BTCUSDC', status: { connected: true, gap: false, age_ms: i } })
        result.current.store.flush()
      }
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(opens).toHaveLength(1)
  })

  it('fetch a chart once when its venue reports a hole and then that it is repaired', async () => {
    const { result } = desk()
    await waitFor(() => expect(opens).toHaveLength(1))
    const status = (gap, i) => ({ t: 'status', venue: V, symbol: 'BTCUSDC', status: { connected: true, gap, age_ms: i } })
    await act(async () => {
      deliver(status(true, 0))
      result.current.store.flush()
      deliver(status(true, 1))
      result.current.store.flush()
      await new Promise((r) => setTimeout(r, 20))
    })
    // Not on the way in, which would race the venue's own repair.
    expect(opens).toHaveLength(1)

    await act(async () => {
      deliver(status(false, 2))
      result.current.store.flush()
    })
    await waitFor(() => expect(opens).toHaveLength(2))

    // And not again while it stays repaired.
    await act(async () => {
      for (let i = 3; i < 30; i++) {
        deliver(status(false, i))
        result.current.store.flush()
      }
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(opens).toHaveLength(2)
  })
})

describe('the requests to the daemon', () => {
  // What opens or closes a feed on the venue is a subs, watch, marks or tape
  // message. They go when what they name changes, never because a frame came.
  it('are not sent again by the frames themselves', async () => {
    desk()
    await waitFor(() => expect(opens).toHaveLength(1))
    await act(() => new Promise((r) => setTimeout(r, 30)))
    const before = sent.length
    await act(async () => {
      for (let i = 0; i < 50; i++) for (const f of frames(i)) deliver(f)
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(sent.slice(before)).toEqual([])
  })
})

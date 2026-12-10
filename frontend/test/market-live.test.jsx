import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook } from '@testing-library/react'

// The desk's widgets read the market from the store now rather than from App,
// see src/features/market/live.jsx. Moving where a figure comes from is how a
// figure ends up stale: right in the store and frozen on screen, because the
// widget drawing it no longer hears when it changes. These pin that each one
// hears its own market and only its own, and that the readers the chart calls
// while it draws see the newest mark rather than the one App last rendered
// with.

// Each plain widget replaced by one that counts its renders and keeps the
// props it was last handed.
const seen = {}
const renders = {}
const stub = (name) => (props) => {
  seen[name] = props
  renders[name] = (renders[name] || 0) + 1
  return null
}
vi.mock('../src/features/chart/ChartGrid.jsx', () => ({ default: stub('grid') }))
vi.mock('../src/features/ticket/Ticket.jsx', () => ({ default: stub('ticket') }))
vi.mock('../src/features/account/Blotter.jsx', () => ({ default: stub('blotter') }))
vi.mock('../src/features/watchlist/Watchlist.jsx', () => ({ default: stub('watch') }))
vi.mock('../src/features/market/OrderBook.jsx', () => ({ default: stub('book'), DepthView: stub('depth') }))
vi.mock('../src/features/market/TradesTape.jsx', () => ({ default: stub('tape') }))
vi.mock('../src/features/market/FundingStats.jsx', () => ({ default: stub('funding') }))
vi.mock('../src/app/TerminalHeader.jsx', () => ({ default: stub('header') }))

const live = await import('../src/features/market/live.jsx')
const { createMarketStore, MarketContext } = await import('../src/features/market/store.js')
const { default: LiveHeader } = await import('../src/app/LiveHeader.jsx')
const { default: TerminalHeader } = await import('../src/app/TerminalHeader.jsx')
const { activeMarket } = await import('../src/features/market/active.js')
const { useTicketState } = await import('../src/features/ticket/useTicketState.js')

const V = 'hyperliquid'
const BTC = `${V}:BTCUSDC`
const ETH = `${V}:ETHUSDC`
const account = { venue: V }

function drawn(el) {
  const store = createMarketStore({ schedule: () => {} })
  render(<MarketContext.Provider value={store}>{el}</MarketContext.Provider>)
  // A frame of the browser: everything written since the last is told.
  const frame = (fn) => act(() => { fn(store); store.flush() })
  return { store, frame }
}

const series = (closes) => ({ n: closes.length, close: closes, t0: 0, key: `${V}|BTCUSDC|1m` })

afterEach(() => {
  cleanup()
  for (const k of Object.keys(seen)) delete seen[k]
  for (const k of Object.keys(renders)) delete renders[k]
})

describe('the book', () => {
  it("draws its own market's depth, and is not drawn again for another's", () => {
    const { frame } = drawn(<live.LiveOrderBook account={account} depthSymbol="BTCUSDC" />)
    frame((s) => s.set('books', { [BTC]: { bids: [[1, 2]], asks: [] } }))
    expect(seen.book.booksBySym[BTC].bids).toEqual([[1, 2]])
    const n = renders.book

    frame((s) => s.set('books', (b) => ({ ...b, [ETH]: { bids: [[9, 9]], asks: [] } })))
    frame((s) => s.set('quotes', (q) => ({ ...q, [ETH]: { bid: 9, ask: 10 } })))
    expect(renders.book).toBe(n)

    frame((s) => s.set('quotes', (q) => ({ ...q, [BTC]: { bid: 1, ask: 2 } })))
    expect(renders.book).toBe(n + 1)
    expect(seen.book.quotesBySym[BTC]).toEqual({ bid: 1, ask: 2 })
  })

  it('is drawn once for a frame that brought many updates', () => {
    const { store } = drawn(<live.LiveOrderBook account={account} depthSymbol="BTCUSDC" />)
    const n = renders.book
    act(() => {
      for (let i = 0; i < 25; i++) store.set('books', { [BTC]: { bids: [[i, 1]], asks: [] } })
      store.flush()
    })
    expect(renders.book).toBe(n + 1)
    expect(seen.book.booksBySym[BTC].bids).toEqual([[24, 1]])
  })
})

describe('the charts', () => {
  it("get every pane's market and the charted price, as each frame lands", () => {
    const { frame } = drawn(
      <live.LiveChartGrid account={account} activeSymbol="BTCUSDC" active={{ id: 'a' }} panes={[]} />,
    )
    // No candle yet: the mid of the book.
    frame((s) => s.set('quotes', { [BTC]: { bid: 100, ask: 102 } }))
    expect(seen.grid.activePrice).toBe(101)
    // A candle: the last close, which is the number on the price axis.
    frame((s) => s.set('series', { a: series([100, 105]) }))
    expect(seen.grid.activePrice).toBe(105)
    expect(seen.grid.seriesByPane.a.n).toBe(2)

    frame((s) => s.set('funding', { [BTC]: { rate: 0.0001, mark: 104 } }))
    expect(seen.grid.fundingBySym[BTC].mark).toBe(104)
    frame((s) => s.set('status', { [BTC]: { connected: true, stale: true } }))
    expect(seen.grid.statusBySym[BTC].stale).toBe(true)
    frame((s) => s.set('tickers', { BTCUSDC: { change_pct: 2.5 } }))
    expect(seen.grid.tickersBySym.BTCUSDC.change_pct).toBe(2.5)
  })
})

describe('the ticket', () => {
  it('works its liquidation figures out again when a mark moves', () => {
    // The estimate reads the marks off the store when it is called, so the
    // ticket is what has to ask again; see LiveTicket.
    let store
    const liqEstimate = vi.fn((venue, symbol, side) => {
      const mark = store.get('funding')[BTC]?.mark || 0
      return side === 'long' ? mark - 50 : mark + 50
    })
    const ui = (
      <live.LiveTicket
        account={account} activeSymbol="BTCUSDC" activePaneId="a"
        sizeUsd="1000" leverage={10} instBySym={{}} liqEstimate={liqEstimate}
      />
    )
    const d = drawn(ui)
    store = d.store
    d.frame((s) => s.set('series', { a: series([100]) }))
    expect(seen.ticket.activePrice).toBe(100)
    d.frame((s) => s.set('funding', { [BTC]: { mark: 100 } }))
    expect(seen.ticket.ticketLiq).toEqual({ long: 50, short: 150 })
    d.frame((s) => s.set('funding', { [BTC]: { mark: 120 } }))
    expect(seen.ticket.ticketLiq).toEqual({ long: 70, short: 170 })
  })

  // A pane moved to another market keeps the last one's candles until its own
  // arrive. Read as the new market's price, they put ETH's 1634.7 in the
  // limit box of a SOL ticket, a buy that would fill at once at the market.
  it("does not price a market off the candles of the one the pane left", () => {
    const ui = (sym) => (
      <live.LiveTicket
        account={account} activeSymbol={sym} activePaneId="a"
        sizeUsd="" leverage={10} instBySym={{}} liqEstimate={() => 0}
      />
    )
    const store = createMarketStore({ schedule: () => {} })
    const wrap = (sym) => <MarketContext.Provider value={store}>{ui(sym)}</MarketContext.Provider>
    const r = render(wrap('ETHUSDC'))
    act(() => { store.set('series', { a: { ...series([1634.7]), symbol: 'ETHUSDC' } }); store.flush() })
    expect(seen.ticket.activePrice).toBe(1634.7)
    r.rerender(wrap('SOLUSDC'))
    expect(seen.ticket.activePrice).toBeNaN()
    act(() => { store.set('quotes', { [`${V}:SOLUSDC`]: { bid: 67.5, ask: 67.7 } }); store.flush() })
    expect(seen.ticket.activePrice).toBeCloseTo(67.6)
    const m = activeMarket(store, V, 'SOLUSDC', 'a')
    expect(m.price).toBeCloseTo(67.6)
  })

  it('has no figures without a size', () => {
    const { frame } = drawn(
      <live.LiveTicket account={account} activeSymbol="BTCUSDC" activePaneId="a"
        sizeUsd="" leverage={10} instBySym={{}} liqEstimate={() => 1} />,
    )
    frame((s) => s.set('series', { a: series([100]) }))
    expect(seen.ticket.ticketLiq).toBeNull()
  })
})

describe('the blotter', () => {
  it("prices each position at its market's newest mark", () => {
    const { frame } = drawn(<live.LiveBlotter positions={[]} />)
    frame((s) => s.set('funding', { [ETH]: { mark: 2000 } }))
    expect(seen.blotter.fundingFor(V, 'ETHUSDC').mark).toBe(2000)
    frame((s) => s.set('funding', { [ETH]: { mark: 2010 } }))
    expect(seen.blotter.fundingFor(V, 'ETHUSDC').mark).toBe(2010)
  })
})

describe('the other widgets', () => {
  it('the watchlist draws the board, the tape its prints, funding its market', () => {
    const { frame } = drawn(
      <>
        <live.LiveWatchlist rows={[]} />
        <live.LiveTradesTape symbol="BTCUSDC" />
        <live.LiveFundingStats venue={V} symbol="BTCUSDC" />
      </>,
    )
    frame((s) => {
      s.set('tickers', { BTCUSDC: { last: 1 } })
      s.set('tape', { key: BTC, prints: [{ seq: 1 }] })
      s.set('funding', { [BTC]: { rate: 0.0002 } })
    })
    expect(seen.watch.tickers.BTCUSDC.last).toBe(1)
    expect(seen.tape.tape.prints).toEqual([{ seq: 1 }])
    expect(seen.funding.funding.rate).toBe(0.0002)

    const tapes = renders.tape
    frame((s) => s.set('funding', { [ETH]: { rate: 1 } }))
    expect(renders.tape).toBe(tapes)
  })
})

describe('the header', () => {
  it("says what the charted market's venue last said", () => {
    const { frame } = drawn(
      <LiveHeader as={TerminalHeader} panes={[{ id: 'a', symbol: 'BTCUSDC' }]}
        venueRef={{ current: V }} send={() => {}} online silentMs={0} />,
    )
    expect(seen.header.worstStatus).toBeNull()
    frame((s) => s.set('status', { [BTC]: { connected: true, stale: true, age_ms: 9000 } }))
    expect(seen.header.worstStatus).toEqual({ connected: true, stale: true, age_ms: 9000 })
  })
})

describe("the chart's readers of the ticket", () => {
  // positionOn is called by the chart while it draws. It is no longer rebuilt
  // when a mark moves, so it has to read the mark when it is called.
  it("carry a position's PnL to the mark at the moment they are called", () => {
    const store = createMarketStore({ schedule: () => {} })
    const positions = { [BTC]: { symbol: 'BTCUSDC', venue: V, side: 'buy', qty: 2, entry: 100, mark: 100, upnl: 0, at_ms: 1 } }
    const { result } = renderHook(() => useTicketState({
      account: { venue: V, positions, orders: {}, leverages: {} },
      activeSymbol: 'BTCUSDC',
      live: () => activeMarket(store, V, 'BTCUSDC', 'a'),
      instBySym: {},
      leverage: 10,
    }))
    const positionOn = result.current.positionOn
    store.set('funding', { [BTC]: { mark: 110, at_ms: 2 } })
    expect(positionOn(V, 'BTCUSDC').upnl).toBe(20)
    store.set('funding', { [BTC]: { mark: 120, at_ms: 3 } })
    // The same reader, not one rebuilt by a render, and the newer mark.
    expect(result.current.positionOn).toBe(positionOn)
    expect(positionOn(V, 'BTCUSDC').upnl).toBe(40)
  })

  it('draw a market plan at the price at the moment they are called', () => {
    const store = createMarketStore({ schedule: () => {} })
    const { result } = renderHook(() => useTicketState({
      account: { venue: V, positions: {}, orders: {}, leverages: {} },
      activeSymbol: 'BTCUSDC',
      live: () => activeMarket(store, V, 'BTCUSDC', 'a'),
      instBySym: {},
      leverage: 10,
    }))
    act(() => result.current.setStaged({
      venue: V, symbol: 'BTCUSDC', side: 'long', mode: 'market', entry: 100, tp: 0, sl: 0, notional: 1000,
    }))
    store.set('series', { a: series([100]) })
    expect(result.current.stagedOn(V, 'BTCUSDC').entry).toBe(100)
    store.set('series', { a: series([100, 125]) })
    expect(result.current.stagedOn(V, 'BTCUSDC').entry).toBe(125)
    expect(result.current.stagedOn(V, 'BTCUSDC').qty).toBe(8)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

// The desk's own parts, replaced by stand-ins that keep the props they were
// handed. What is under test is the arrangement: which part is on screen, and
// what the phone changes about what each part is given.
const seen = {}
const stub = (name) => (props) => {
  seen[name] = props
  return <div data-testid={name} />
}
vi.mock('../src/features/chart/ChartGrid.jsx', () => ({ default: stub('chart') }))
vi.mock('../src/features/chart/DrawTools.jsx', () => ({ default: stub('draw') }))
vi.mock('../src/features/market/OrderBook.jsx', () => ({ default: stub('book'), DepthControls: stub('depthControls'), DepthView: stub('depth') }))
vi.mock('../src/features/ticket/Ticket.jsx', () => ({ default: stub('ticket') }))
vi.mock('../src/features/account/Blotter.jsx', () => ({ default: stub('blotter') }))
vi.mock('../src/features/watchlist/Watchlist.jsx', () => ({ default: stub('watch') }))
vi.mock('../src/features/market/TradesTape.jsx', () => ({ default: stub('tape') }))
vi.mock('../src/features/market/FundingStats.jsx', () => ({ default: stub('funding') }))

const { default: PhoneDesk, WHEEL_ROW, WHEEL_SETTLE_MS, wheelHome } = await import('../src/features/phone/PhoneDesk.jsx')
const { MarketContext, createMarketStore } = await import('../src/features/market/store.js')

function props(over = {}) {
  const panes = [{ id: 'a', symbol: 'BTCUSDC' }, { id: 'b', symbol: 'ETHUSDC' }, { id: 'c', symbol: 'SOLUSDC' }]
  return {
    hidden: false,
    chartProps: {
      layout: { panes: 3 }, layoutId: 'one-two', panes, active: panes[2], activeSymbol: 'SOLUSDC',
      account: { venue: 'hyperliquid' },
      coloursFor: vi.fn(), indicatorsFor: vi.fn(), setPaneIndicators: vi.fn(),
      turnIndicatorOff: vi.fn(), patchIndicator: vi.fn(),
      drawingsOn: vi.fn(), addDrawing: vi.fn(), removeDrawing: vi.fn(),
    },
    sideProps: {
      depth: 'dom', setDepth: vi.fn(), account: { venue: 'hyperliquid' }, instBySym: {},
      activeSymbol: 'SOLUSDC', activePaneId: 'c', depthSymbol: 'SOLUSDC', liqEstimate: () => 0,
    },
    blotterProps: { onFocusPosition: vi.fn(), onHoverOrder: vi.fn() },
    watchProps: { onPick: vi.fn() },
    drawProps: {},
    staged: null,
    fireArmed: vi.fn(),
    canTrade: true,
    priceDp: 2,
    ...over,
  }
}

// The phone reads the market off the store, as the desk does, and the price
// the bar shows is the charted market's: SOLUSDC, with no candle yet, at the
// mid of its book. Nothing here waits for a frame, so the store is never told
// to notify; what it holds is set before the desk is drawn.
function renderDesk(p) {
  const store = createMarketStore({ schedule: () => {} })
  store.set('quotes', { 'hyperliquid:SOLUSDC': { bid: 150.5, ask: 150.5 } })
  return render(<MarketContext.Provider value={store}><PhoneDesk {...p} /></MarketContext.Provider>)
}

const tab =(name) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}$`) }))

beforeEach(() => { localStorage.clear(); for (const k of Object.keys(seen)) delete seen[k] })
afterEach(cleanup)

describe('the phone desk', () => {
  // One chart, the one the ticket points at, and never the desk's layout: a
  // phone that drew three panes would draw three unreadable ones, and one that
  // set the layout would rearrange the desk saved on the account.
  it('draws the active chart alone, filed under its own slot', () => {
    const p = props()
    renderDesk(p)
    expect(seen.chart.layoutId).toBe('single')
    expect(seen.chart.panes.map((x) => x.id)).toEqual(['c'])
    seen.chart.indicatorsFor(0)
    expect(p.chartProps.indicatorsFor).toHaveBeenCalledWith(2)
    seen.chart.setPaneIndicators(0, ['vwap'])
    expect(p.chartProps.setPaneIndicators).toHaveBeenCalledWith(2, ['vwap'])
    seen.chart.addDrawing('SOLUSDC', { id: 'x' }, 0, 'time')
    expect(p.chartProps.addDrawing).toHaveBeenCalledWith('SOLUSDC', { id: 'x' }, 2, 'time')
  })

  // The Trade tab is the ticket alone; the book, the ladder, the prints and
  // funding are on the Market tab, one at a time, picked from a row there.
  // Which one is App's, since it decides what is asked of the daemon, and so
  // is whether the tab is up: the row reports the press, the tab reports
  // itself, and each draws what it is handed.
  it('keeps the Trade tab to the ticket, and the market widgets on the Market tab', () => {
    const setPanel = vi.fn()
    const onShown = vi.fn()
    const p = props({
      marketProps: {
        panel: 'book', setPanel, onShown,
        tape: { symbol: 'SOLUSDC', venue: 'hyperliquid' },
        funding: { symbol: 'SOLUSDC', venue: 'hyperliquid' },
      },
    })
    renderDesk(p)
    tab('Trade')
    expect(screen.getByTestId('ticket').closest('section').hidden).toBe(false)
    expect(screen.getByTestId('book').closest('section').hidden).toBe(true)
    expect(screen.getByTestId('book').closest('section').contains(screen.getByTestId('ticket'))).toBe(false)
    expect(onShown).toHaveBeenLastCalledWith(false)
    tab('Market')
    expect(onShown).toHaveBeenLastCalledWith(true)
    expect(screen.getByTestId('book').closest('section').hidden).toBe(false)
    expect(seen.book.depth).toBe('book')
    fireEvent.click(screen.getByRole('button', { name: 'Trades' }))
    expect(setPanel).toHaveBeenCalledWith('trades')
    cleanup()
    renderDesk({ ...p, marketProps: { ...p.marketProps, panel: 'trades' } })
    expect(screen.queryByTestId('book')).toBeNull()
    expect(seen.tape.symbol).toBe('SOLUSDC')
    cleanup()
    renderDesk({ ...p, marketProps: { ...p.marketProps, panel: 'funding' } })
    expect(seen.funding.symbol).toBe('SOLUSDC')
  })

  // The pair on the Market tab names the chart's market, and pressing it goes
  // to that chart.
  it("goes to the chart from the Market tab's pair", () => {
    renderDesk(props({ marketProps: { panel: 'trades', tape: { symbol: 'SOLUSDC' } } }))
    tab('Market')
    expect(screen.getByTestId('chart').closest('section').hidden).toBe(true)
    act(() => seen.tape.onPair())
    expect(screen.getByTestId('chart').closest('section').hidden).toBe(false)
  })

  // The chart theme is in the chart's strip, beside Follow, rather than at the
  // foot of the drawing rail, where nobody looking to recolour the chart went.
  it("hands the chart theme to the chart's strip, not the drawing rail", () => {
    renderDesk(props({ themeProps: {} }))
    expect(seen.chart.paneTools?.props?.btnClass).toBe('tf-theme')
    fireEvent.click(screen.getByRole('button', { name: /Draw/ }))
    expect(seen.draw.theme).toBeUndefined()
  })

  // The Trade tab sends from its own ticket, so the chart's Long and Short
  // are not drawn under it as a second pair of buttons for the same order.
  it('keeps the Long and Short bar to the Chart tab', () => {
    renderDesk(props())
    expect(screen.getByRole('button', { name: 'Long' })).toBeTruthy()
    tab('Trade')
    expect(screen.queryByRole('button', { name: 'Long' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Short' })).toBeNull()
  })

  // The Long and Short under the thumb are W and S: they draw a market plan,
  // and the strip on the chart sends it.
  it('arranges a market plan from the bar, and shows it on the chart', () => {
    const p = props()
    renderDesk(p)
    fireEvent.click(screen.getByRole('button', { name: 'Long' }))
    expect(p.fireArmed).toHaveBeenCalledWith('long', 'market')
    expect(screen.getByTestId('chart').closest('section').hidden).toBe(false)
  })

  // Once a plan is drawn, the bar Long and Short were pressed on becomes the
  // confirmation for it: one place on a phone where an order is confirmed,
  // the Chart tab, where the plan is drawn.
  it('turns into Send and Discard while a market plan is drawn', () => {
    const p = props({ staged: { symbol: 'SOLUSDC', side: 'short', mode: 'market', entry: 149 } })
    renderDesk(p)
    expect(screen.queryByRole('button', { name: 'Long' })).toBeNull()
    expect(screen.getByText('150.50')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send Short' }))
    expect(p.fireArmed).toHaveBeenCalledWith('short', 'market', 150.5)
  })

  // Send where the side was pressed: Long is on the left, so Send Long is;
  // Short on the right, so Send Short is.
  it('puts Send on the side the plan was drawn from', () => {
    const order = (side) => {
      renderDesk(props({ staged: { symbol: 'SOLUSDC', side, mode: 'market', entry: 150 } }))
      const names = [...document.querySelectorAll('.ph-tradebar-plan button')].map((b) => b.textContent)
      cleanup()
      return names
    }
    expect(order('long')).toEqual(['Send Long', 'Discard'])
    expect(order('short')).toEqual(['Discard', 'Send Short'])
  })

  it('sends a limit plan at its own price', () => {
    const p = props({ staged: { symbol: 'SOLUSDC', side: 'long', mode: 'limit', entry: 140 } })
    renderDesk(p)
    expect(screen.getByText('LMT')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send Long' }))
    expect(p.fireArmed).toHaveBeenCalledWith('long', 'limit', 140)
  })

  // Escape, not the plan's discard alone, which would leave a sticky arm
  // behind and make the next tap on the chart an order.
  it('discards the plan the way Escape does', () => {
    const keys = []
    const onKey = (e) => keys.push(e.key)
    window.addEventListener('keydown', onKey)
    renderDesk(props({ staged: { symbol: 'SOLUSDC', side: 'long', mode: 'market' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    window.removeEventListener('keydown', onKey)
    expect(keys).toEqual(['Escape'])
  })

  // MKT and LMT on an endless wheel: whichever row the wheel settles on is
  // the mode, and in LMT, Long and Short draw a limit plan.
  describe('the order type wheel', () => {
    // jsdom does no layout and keeps no scroll position, so one is kept here
    // for each element, the way a browser would.
    const pos = new WeakMap()
    let saved
    beforeEach(() => {
      saved = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      Object.defineProperty(Element.prototype, 'scrollTop', {
        configurable: true,
        get() { return pos.get(this) ?? 0 },
        set(v) { pos.set(this, v) },
      })
    })
    afterEach(() => {
      if (saved) Object.defineProperty(Element.prototype, 'scrollTop', saved)
      else delete Element.prototype.scrollTop
      vi.useRealTimers()
    })

    const track = () => screen.getByRole('listbox', { name: 'Order type' })
    const row = () => Math.round(track().scrollTop / WHEEL_ROW)
    // A finger moving the drum n rows: up the list is a negative n.
    const turnBy = (n) => {
      track().scrollTop = (row() + n) * WHEEL_ROW
      fireEvent.scroll(track())
    }
    const settle = () => act(() => { vi.advanceTimersByTime(WHEEL_SETTLE_MS) })
    const mode = () => document.querySelector('.ph-wheel').dataset.mode
    const band = () => screen.getByRole('option', { selected: true }).textContent

    it('takes the row it settles on, and Long draws that kind', () => {
      vi.useFakeTimers()
      const p = props()
      renderDesk(p)
      expect(row()).toBe(wheelHome(0))
      expect(band()).toBe('MKT')
      turnBy(-1)
      // The band shows where the drum is; passing through is not choosing.
      expect(band()).toBe('LMT')
      expect(mode()).toBe('market')
      settle()
      expect(mode()).toBe('limit')
      expect(localStorage.getItem('tb.phone.ordermode.v1')).toBe('limit')
      fireEvent.click(screen.getByRole('button', { name: 'Long' }))
      expect(p.fireArmed).toHaveBeenCalledWith('long', 'limit')
    })

    // No ends: every settle brings the drum back to the middle on a row that
    // shows the same choice, so it turns the same way for as long as the
    // finger keeps going.
    it('turns either way without ever reaching an end', () => {
      vi.useFakeTimers()
      renderDesk(props())
      const seen = []
      for (let n = 0; n < 12; n++) {
        turnBy(-1)
        settle()
        seen.push(mode())
        expect(row()).toBe(wheelHome(n % 2 === 0 ? 1 : 0))
      }
      expect(seen).toEqual(Array.from({ length: 12 }, (_, n) => (n % 2 === 0 ? 'limit' : 'market')))
      turnBy(13)
      settle()
      expect(mode()).toBe('limit')
      expect(row()).toBe(wheelHome(1))
    })

    it('does not take a row the wheel only passed through', () => {
      vi.useFakeTimers()
      renderDesk(props())
      turnBy(1)
      act(() => { vi.advanceTimersByTime(WHEEL_SETTLE_MS / 2) })
      turnBy(-1)
      settle()
      expect(mode()).toBe('market')
      expect(localStorage.getItem('tb.phone.ordermode.v1')).not.toBe('limit')
    })

    // For whoever does not think to swipe it: one row on, to the other choice.
    it('turns one row on a tap', () => {
      renderDesk(props())
      fireEvent.click(screen.getByRole('option', { selected: true }))
      expect(mode()).toBe('limit')
      expect(row()).toBe(wheelHome(0) + 1)
      expect(band()).toBe('LMT')
      fireEvent.click(screen.getByRole('option', { selected: true }))
      expect(mode()).toBe('market')
      expect(band()).toBe('MKT')
    })
  })

  it('leaves a plan on another market to that market', () => {
    renderDesk(props({ staged: { symbol: 'BTCUSDC', side: 'long', mode: 'market' } }))
    expect(screen.getByRole('button', { name: 'Long' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send Long' })).toBeNull()
  })

  // The order book is one widget, as on the desk: it switches between the
  // book and the ladder inside itself, and keeps the choice on this phone.
  // The desk's saved view is the desk's book's, and is left alone; the pair
  // is the chart's, shown and fixed, as App hands it.
  it("switches the book and the ladder inside the one widget, without touching the desk's choice", () => {
    const setPanel = vi.fn()
    const p = props({ marketProps: { panel: 'book', setPanel, book: { pairLocked: true, bookLink: null } } })
    renderDesk(p)
    expect(screen.queryByRole('button', { name: 'DOM' })).toBeNull()
    expect(seen.book.depth).toBe('book')
    act(() => seen.book.setDepth('dom'))
    expect(seen.book.depth).toBe('dom')
    expect(setPanel).not.toHaveBeenCalled()
    expect(p.sideProps.setDepth).not.toHaveBeenCalled()
    expect(seen.book.pairLocked).toBe(true)
    expect(seen.book.bookLink).toBeNull()
  })

  it('charts a market picked from the list, and a position pressed in the ledger', () => {
    const p = props()
    renderDesk(p)
    tab('Watchlist')
    act(() => seen.watch.onPick('ETHUSDC'))
    expect(p.watchProps.onPick).toHaveBeenCalledWith('ETHUSDC')
    expect(screen.getByTestId('chart').closest('section').hidden).toBe(false)

    tab('Portfolio')
    act(() => seen.blotter.onFocusPosition({ symbol: 'BTCUSDC' }))
    expect(p.blotterProps.onFocusPosition).toHaveBeenCalled()
    expect(screen.getByTestId('chart').closest('section').hidden).toBe(false)
  })

  it('remembers the tab on this device only', () => {
    renderDesk(props())
    tab('Portfolio')
    expect(localStorage.getItem('tb.phone.tab.v1')).toBe('positions')
  })
})

// The Chart tab has Long and Short but no amount box, so a press with no size
// on a phone has to say which tab the box is on. The desk keeps its wording,
// because there the box is beside the chart.
describe('the refusal for an order with no size', () => {
  it('names the Trade tab on a phone and not on the desk', async () => {
    const { noSizeNotice } = await import('../src/features/ticket/useFire.js')
    expect(noSizeNotice(true)).toBe('Please enter an order amount in the Trade tab')
    expect(noSizeNotice(false)).toBe('Please enter an order amount')
  })
})

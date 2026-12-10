import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import OrderBook from '../src/features/market/OrderBook.jsx'
import { bookSub } from '../src/features/market/useSeries.js'

vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => Promise.resolve([
    { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
    { symbol: 'SOLUSDC', base: 'SOL', quote: 'USDC' },
  ]),
}))

/**
 * The book reads a pair of its own, chosen in its tab, rather than whichever
 * chart was pressed last.
 */
const BOOKS = {
  'hyperliquid:BTCUSDC': { bids: [{ p: 60000, s: 1 }], asks: [{ p: 60001, s: 1 }] },
  'hyperliquid:SOLUSDC': { bids: [{ p: 150, s: 40 }], asks: [{ p: 150.1, s: 30 }] },
}
const INST = { BTCUSDC: { tick_size: 1 }, SOLUSDC: { tick_size: 0.1 } }

const book = (over = {}) => render(
  <OrderBook
    frame={{ id: 'book', title: 'Book' }}
    account={{ venue: 'hyperliquid' }}
    depthSymbol="SOLUSDC"
    setDepthSymbol={() => {}}
    activeSymbol="BTCUSDC"
    booksBySym={BOOKS}
    quotesBySym={{}}
    instBySym={INST}
    depth="book"
    setDepth={() => {}}
    groups={[{ step: 0.1, dp: 1 }]}
    group={{ step: 0.1, dp: 1 }}
    groupIdx={0}
    setGroupIdx={() => {}}
    watch={[]}
    {...over}
  />,
).container

describe('the book', () => {
  afterEach(cleanup)

  it('draws its own pair, not the charted one', () => {
    const c = book()
    const prices = [...c.querySelectorAll('.bk-price')].map((n) => n.textContent)
    expect(prices).toContain('150.0')
    expect(prices).not.toContain('60,000.0')
  })

  it('names its pair inside the widget and changes it from there', async () => {
    const pick = vi.fn()
    const c = book({ setDepthSymbol: pick })
    expect(c.querySelector('.wf-tab .pair-select-btn')).toBeNull()
    const btn = c.querySelector('.wf-body .pair-select-btn')
    expect(btn).toHaveTextContent('SOLUSDC')
    fireEvent.click(btn)
    const row = await vi.waitFor(() => {
      const r = [...c.querySelectorAll('.sym-row')].find((n) => n.textContent.includes('BTCUSDC'))
      if (!r) throw new Error('no row yet')
      return r
    })
    fireEvent.click(row)
    expect(pick).toHaveBeenCalledWith('BTCUSDC')
  })
})

describe('the book subscription', () => {
  it('asks for a feed when no chart is on the pair', () => {
    expect(bookSub([{ symbol: 'BTCUSDC' }], 'SOLUSDC')).toEqual({ symbol: 'SOLUSDC', tf: '1m' })
  })

  it('asks for nothing when a chart already holds it', () => {
    expect(bookSub([{ symbol: 'SOLUSDC', tf: '5m' }], 'SOLUSDC')).toBeNull()
    expect(bookSub([], '')).toBeNull()
  })
})

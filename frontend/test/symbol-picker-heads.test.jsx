import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import SymbolPicker from '../src/features/market/SymbolPicker.jsx'

vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => Promise.resolve([
    { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
    { symbol: 'ETHUSDC', base: 'ETH', quote: 'USDC' },
    { symbol: 'SOLUSDC', base: 'SOL', quote: 'USDC' },
    { symbol: 'ZECUSDC', base: 'ZEC', quote: 'USDC' },
  ]),
}))

/**
 * The market search heads what you keep and what there is, and finds what you
 * keep on this exchange's own contracts: a watchlist saved on another exchange
 * names BTCUSDT, and this one lists BTCUSDC.
 */
const heads = (c) => [...c.querySelectorAll('.pick-head')].map((n) => n.textContent)
const rows = (c) => [...c.querySelectorAll('.sym-row .sr-sym')].map((n) => n.textContent)

describe('the market search', () => {
  afterEach(cleanup)

  it('heads the watchlist and the rest, the watchlist on this exchange', async () => {
    const watch = [{ symbol: 'ZECUSDT' }, { symbol: 'ETHUSDT' }]
    const c = render(
      <SymbolPicker value="BTCUSDC" venue="hyperliquid" watchlist={watch} onPick={() => {}} onClose={() => {}} />,
    ).container
    await waitFor(() => expect(rows(c).length).toBe(4))
    expect(heads(c)).toEqual(['Watchlist', 'All markets'])
    expect(rows(c).slice(0, 2)).toEqual(['ZECUSDC', 'ETHUSDC'])
  })

  // The watchlist's own picker passes no watchlist. It used to pin the majors
  // under Popular, a second list over the one being added to; now it is every
  // market, under no heading.
  it('has no Popular section and no headings when there is no watchlist', async () => {
    const c = render(<SymbolPicker value="" venue="hyperliquid" onPick={() => {}} onClose={() => {}} />).container
    await waitFor(() => expect(rows(c).length).toBe(4))
    expect(heads(c)).toEqual([])
    expect(c.textContent).not.toContain('Popular')
  })
})

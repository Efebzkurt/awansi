import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import SymbolPicker from '../src/features/market/SymbolPicker.jsx'

vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => Promise.resolve([
    { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC', class: 'crypto' },
    { symbol: 'GOLDUSDC', base: 'GOLD', quote: 'USDC', class: 'crypto' },
    { symbol: 'XYZ:TSLAUSDC', base: 'TSLA', quote: 'USDC', dex: 'xyz', class: 'stock', name: 'Tesla' },
    { symbol: 'XYZ:GOLDUSDC', base: 'GOLD', quote: 'USDC', dex: 'xyz', class: 'commodity', name: 'Gold' },
    { symbol: 'XYZ:EURUSDC', base: 'EUR', quote: 'USDC', dex: 'xyz', class: 'fx', name: 'Euro' },
  ]),
}))

/**
 * The market search across kinds of market. xyz's shares, commodities and
 * currencies sit in the same list as the crypto, so the list can be narrowed
 * to one kind, a name finds its ticker, and a row reads TSLAUSDC like any
 * coin's, never the wire's XYZ:TSLAUSDC and with no exchange tag.
 */
const rows = (c) => [...c.querySelectorAll('.sym-row .sr-sym')].map((n) => n.textContent)
const names = (c) => [...c.querySelectorAll('.sym-row .sr-base')].map((n) => n.textContent)
const kinds = (c) => [...c.querySelectorAll('.sym-kinds .seg-btn')].map((n) => n.textContent)

describe('the market search across kinds', () => {
  afterEach(cleanup)

  it('offers the kinds the list has, and narrows to one', async () => {
    const c = render(<SymbolPicker value="" venue="hyperliquid" onPick={() => {}} onClose={() => {}} />).container
    await waitFor(() => expect(rows(c).length).toBe(5))
    expect(kinds(c)).toEqual(['All', 'Crypto', 'Stocks', 'Commodities', 'FX'])

    fireEvent.click([...c.querySelectorAll('.sym-kinds .seg-btn')].find((b) => b.textContent === 'Commodities'))
    expect(rows(c)).toEqual(['GOLDUSDC'])

    fireEvent.click([...c.querySelectorAll('.sym-kinds .seg-btn')].find((b) => b.textContent === 'Crypto'))
    expect(rows(c)).toEqual(['BTCUSDC', 'GOLDUSDC'])
  })

  it('finds a market by its name, and picks it by its symbol', async () => {
    const onPick = vi.fn()
    const c = render(<SymbolPicker value="" venue="hyperliquid" onPick={onPick} onClose={() => {}} />).container
    await waitFor(() => expect(rows(c).length).toBe(5))
    fireEvent.change(c.querySelector('.sym-input'), { target: { value: 'tesla' } })
    expect(rows(c)).toEqual(['TSLAUSDC'])
    fireEvent.click(c.querySelector('.sym-row'))
    expect(onPick).toHaveBeenCalledWith('XYZ:TSLAUSDC')
  })

  // A row shows its ticker, as a coin's does, never the name: ANT read
  // Anthropic beside a BTC that read BTC.
  it('shows every market by its ticker, a share as a coin', async () => {
    const c = render(<SymbolPicker value="" venue="hyperliquid" onPick={() => {}} onClose={() => {}} />).container
    await waitFor(() => expect(rows(c).length).toBe(5))
    fireEvent.change(c.querySelector('.sym-input'), { target: { value: 'tesla' } })
    expect(names(c)).toEqual(['TSLA'])
  })

  // The coin and xyz's gold share a ticker: the coin leads, and both show.
  it('puts the main list first where two exchanges share a ticker', async () => {
    const onPick = vi.fn()
    const c = render(<SymbolPicker value="" venue="hyperliquid" onPick={onPick} onClose={() => {}} />).container
    await waitFor(() => expect(rows(c).length).toBe(5))
    fireEvent.change(c.querySelector('.sym-input'), { target: { value: 'gold' } })
    expect(names(c)).toEqual(['GOLD', 'GOLD'])
    fireEvent.click(c.querySelector('.sym-row'))
    expect(onPick).toHaveBeenCalledWith('GOLDUSDC')
  })
})

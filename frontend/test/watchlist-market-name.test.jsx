import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import Watchlist from '../src/features/watchlist/Watchlist.jsx'

// xyz markets carry a name now, Tesla or Gold, read from trade.xyz. A row saved
// before they did has an empty name on disk, and showed the ticker twice,
// TSLA over TSLA. It takes the instrument's name when it has none of its own.

const draw = (rows, instruments) => (
  <Watchlist rows={rows} tickers={{}} instruments={instruments} current=""
    venue="hyperliquid" onPick={() => {}} onChange={() => {}} onClose={() => {}} />
)

const names = (container) => [...container.querySelectorAll('.watch-full')].map((n) => n.textContent)

afterEach(cleanup)

describe('a watchlist row name', () => {
  it('comes from the instrument when the saved row has none', () => {
    const { container } = render(draw(
      [{ symbol: 'XYZ:TSLAUSDC', base: 'TSLA', quote: 'USDC', name: '' }],
      { 'XYZ:TSLAUSDC': { symbol: 'XYZ:TSLAUSDC', base: 'TSLA', name: 'Tesla' } },
    ))
    expect(names(container)).toEqual(['Tesla'])
  })

  it('keeps the saved name, and the ticker where nobody has one', () => {
    const { container } = render(draw(
      [
        { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC', name: 'Bitcoin' },
        { symbol: 'XYZ:XYZ100USDC', base: 'XYZ100', quote: 'USDC', name: '' },
      ],
      { BTCUSDC: { symbol: 'BTCUSDC', base: 'BTC' }, 'XYZ:XYZ100USDC': { symbol: 'XYZ:XYZ100USDC', base: 'XYZ100' } },
    ))
    expect(names(container)).toEqual(['Bitcoin', 'XYZ100'])
  })
})

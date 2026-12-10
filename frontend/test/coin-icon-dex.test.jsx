import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'

import { CoinIcon } from '../src/shared/ui/CoinIcon.jsx'

// A builder market's logo is asked for with its dex, so the daemon answers with
// Hyperliquid's picture for the market and never CoinGecko's for the ticker,
// which for GOLD or TSLA is some token's. These were drawn as lettermarks,
// unasked, before the daemon kept any.

afterEach(cleanup)

describe('a market icon', () => {
  it('asks for a builder market by its dex', () => {
    const { container } = render(<CoinIcon base="TSLA" dex="xyz" cls="watch" />)
    expect(container.querySelector('.watch-logo').getAttribute('src')).toBe('/api/coin-icon/TSLA?dex=xyz')
  })

  it('asks for a coin as it did', () => {
    const { container } = render(<CoinIcon base="BTC" cls="watch" />)
    expect(container.querySelector('.watch-logo').getAttribute('src')).toBe('/api/coin-icon/BTC')
  })

  it('draws the lettermark when there is no picture', () => {
    const { container } = render(<CoinIcon base="EBAY" dex="xyz" cls="watch" />)
    fireEvent.error(container.querySelector('.watch-logo'))
    expect(container.querySelector('.watch-logo')).toBeNull()
    expect(container.querySelector('.watch-mark').textContent).toBe('EBA')
  })
})

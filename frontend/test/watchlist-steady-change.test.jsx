import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import Watchlist from '../src/features/watchlist/Watchlist.jsx'

// The 24h $ and % columns keep the day's colour and nothing else. They used to
// light up for 0.7s on every print, a glow and the $ column coming up to full
// brightness, which read as the figures changing colour and weight while being
// read.

const rows = [{ symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC', name: 'Bitcoin' }]

const draw = (tickers) => (
  <Watchlist rows={rows} tickers={tickers} instruments={{}} current="BTCUSDC"
    venue="hyperliquid" onPick={() => {}} onChange={() => {}} onClose={() => {}} />
)

afterEach(cleanup)

describe('the watchlist change columns', () => {
  it('hold the same classes when a print moves the price', () => {
    const { container, rerender } = render(
      draw({ BTCUSDC: { symbol: 'BTCUSDC', last: 63000, change: -150, change_pct: -0.24 } }),
    )
    const classes = () => [...container.querySelectorAll('.watch-abs, .watch-pct')].map((n) => n.className)
    const before = classes()
    expect(before).toEqual(['watch-abs down', 'watch-pct down'])

    rerender(draw({ BTCUSDC: { symbol: 'BTCUSDC', last: 63010, change: -140, change_pct: -0.22 } }))
    expect(classes()).toEqual(before)
  })
})

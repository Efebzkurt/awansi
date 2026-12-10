import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import Blotter from '../src/features/account/Blotter.jsx'

/**
 * What a position is worth, beside its size, in the coin the market is quoted
 * in. It read "$11.1k", and nothing on a USDC or a USDT market is dollars.
 */
const POS = {
  venue: 'hyperliquid', symbol: 'BTCUSDC', side: 'buy', qty: 0.15, entry: 72_000, mark: 74_000,
  leverage: 10, liq: 65_000, margin_mode: 'cross', margin: 1100, upnl: 300, at_ms: 1, opened_ms: 1,
}

const worth = (p) => render(
  <Blotter orders={{}} positions={[p]} venue="hyperliquid" dpFor={() => 1} freeFor={() => 500} tiersFor={() => []} />,
).container.querySelector('.pos-worth').textContent

describe('the worth of a position', () => {
  afterEach(cleanup)

  it('is in USDC on a USDC market', () => {
    expect(worth(POS)).toBe('11.1k USDC')
  })

  it('is in USDT on a USDT market', () => {
    expect(worth({ ...POS, symbol: 'BTCUSDT' })).toBe('11.1k USDT')
  })
})

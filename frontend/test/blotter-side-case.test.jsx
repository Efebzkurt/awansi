import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import Blotter from '../src/features/account/Blotter.jsx'
import { OrderRow } from '../src/features/account/blotter/OrderRow.jsx'
import { OrderHistoryRow } from '../src/features/account/blotter/History.jsx'

/**
 * The side of a row, BUY or SELL, in capitals: on a position, on an open
 * order and in the order history alike. It read "sell" on the first two and
 * "Sell" on the third.
 */
const sideOf = (container) => container.querySelector('.ord-side').textContent

afterEach(cleanup)

describe('the side of a row', () => {
  it('is in capitals on a position', () => {
    const pos = {
      venue: 'hyperliquid', symbol: 'BTCUSDC', side: 'sell', qty: 0.05, entry: 43_690, mark: 43_700,
      leverage: 2, liq: 140_000, margin_mode: 'cross', margin: 1094, upnl: -0.5, at_ms: 1, opened_ms: 1,
    }
    const { container } = render(
      <Blotter orders={{}} positions={[pos]} venue="hyperliquid" dpFor={() => 1}
        freeFor={() => 500} tiersFor={() => []} />,
    )
    expect(sideOf(container)).toBe('SELL')
  })

  it('is in capitals on an open order', () => {
    const o = {
      venue: 'hyperliquid', symbol: 'BTCUSDC', side: 'buy', type: 'limit',
      price: 43_000, qty: 0.05, filled_qty: 0, status: 'open', venue_order_id: '1',
    }
    const { container } = render(<OrderRow o={o} dp={1} levels={{ tp: 0, sl: 0 }} tipFor={() => ({})} />)
    expect(sideOf(container)).toBe('BUY')
  })

  it('is in capitals in the order history', () => {
    const o = {
      kind: 'order', id: '1', symbol: 'BTCUSDC', side: 'sell', type: 'Limit',
      price: '43740', avg_price: '43744', trigger_price: '', orig_qty: '0.1', executed_qty: '0.1',
      status: 'filled', reduce_only: false, close_position: false,
      created_ms: 1789743042306, updated_ms: 1789744190056, actual_order_id: '1',
    }
    const { container } = render(<OrderHistoryRow o={o} venue="hyperliquid" tipFor={() => ({})} />)
    expect(sideOf(container)).toBe('SELL')
  })
})

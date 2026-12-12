import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

const empty = () => Promise.resolve({ ok: true, json: async () => ({}) })
vi.mock('../src/shared/api/account.js', () => ({
  fetchBalances: empty, fetchExchanges: empty, fetchLeverage: empty, fetchPositions: empty,
  connectExchange: empty, mintHyperliquidAgent: empty, approveHyperliquidAgent: empty,
  setMarginType: empty, setLeverage: empty, verifyExchange: empty, disconnectExchange: empty,
  selectVenue: empty, reportObserved: empty, fetchMarginTypes: empty,
}))
const answer = { order: null }
vi.mock('../src/shared/api/orders.js', () => ({
  listOrders: empty,
  amendOrder: () => Promise.resolve(answer),
}))

const { useAccount } = await import('../src/features/account/useAccount.js')

afterEach(cleanup)

const stop = {
  venue_order_id: 'held:s:1', coid: 'aa', symbol: 'BTCUSDC', side: 'buy', type: 'stop',
  trigger_price: 47698, qty: 0.31, filled_qty: 0, status: 'open',
}

async function amendTo(reply) {
  answer.order = reply
  const { result } = renderHook(() => useAccount({ authed: true, venue: 'propr' }))
  act(() => { result.current.onMessage({ t: 'order', venue: 'propr', order: stop, quiet: true }) })
  await act(async () => {
    await result.current.amendOrder('held:s:1', 'propr', 'BTCUSDC', { trigger_price: reply.price || reply.trigger_price })
  })
  return result.current.toasts.map((t) => `${t.title} ${t.detail || ''}`).join(' | ')
}

// A stop buy let go of under the price comes back from the daemon as a limit.
// The line on the chart looks the same either way, so the toast is where the
// reader learns the order will now wait for a dip rather than a breakout.
describe('an entry dragged across the market', () => {
  it('says it is now a limit, at its price', async () => {
    const said = await amendTo({
      venue_order_id: 'r-2', coid: 'bb', symbol: 'BTCUSDC', side: 'buy', type: 'limit',
      price: 47500, qty: 0.31, status: 'open',
    })
    expect(said).toMatch(/Now a Limit Order BTCUSDC 0\.31 at 47500/)
  })

  it('says a stop triggers, rather than naming no level at all', async () => {
    const said = await amendTo({
      venue_order_id: 'held:s:2', coid: 'cc', symbol: 'BTCUSDC', side: 'buy', type: 'stop',
      trigger_price: 47800, qty: 0.31, status: 'open',
    })
    expect(said).toMatch(/Order Amended BTCUSDC 0\.31 triggers at 47800/)
    expect(said).not.toMatch(/Now a/)
  })
})

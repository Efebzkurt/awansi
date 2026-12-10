import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

// Each margin-types answer is held until the test lets it go, keyed by what
// was asked: "venue" or "venue:symbol".
const pending = {}
const answer = (key, body) => act(async () => {
  pending[key]({ ok: true, json: async () => body })
  await Promise.resolve()
})
const empty = () => Promise.resolve({ ok: true, json: async () => ({}) })

vi.mock('../src/shared/api/account.js', () => ({
  fetchBalances: empty, fetchExchanges: empty, fetchLeverage: empty, fetchPositions: empty,
  connectExchange: empty, mintHyperliquidAgent: empty, approveHyperliquidAgent: empty,
  setMarginType: empty, setLeverage: empty, verifyExchange: empty, disconnectExchange: empty,
  selectVenue: empty, reportObserved: empty,
  fetchMarginTypes: (venue, symbol = '') => new Promise((resolve) => {
    pending[symbol ? `${venue}:${symbol}` : venue] = resolve
  }),
}))
vi.mock('../src/shared/api/orders.js', () => ({ listOrders: empty }))

const { useAccount } = await import('../src/features/account/useAccount.js')

afterEach(cleanup)

// The terminal opens on the default venue until /api/me names the one chosen.
// A market's setting asked of the first and answered after the switch was
// merged into the second: on Propr, the ticket drew Hyperliquid's "Isolated
// 10x" for BTC while Propr had it at cross 1x (seen live, 2026-12-01).
describe('a market setting read across a venue switch', () => {
  it('is dropped when it answers for a venue no longer selected', async () => {
    const { result, rerender } = renderHook((me) => useAccount(me), {
      initialProps: { authed: true, venue: 'hyperliquid' },
    })
    act(() => { result.current.readSetting('BTCUSDC') })

    rerender({ authed: true, venue: 'propr' })
    await answer('propr', { modes: { BTCUSDC: 'cross' }, leverages: { BTCUSDC: 1 } })
    await answer('hyperliquid:BTCUSDC', { modes: { BTCUSDC: 'isolated' }, leverages: { BTCUSDC: 10 } })

    expect(result.current.venue).toBe('propr')
    expect(result.current.marginTypes.BTCUSDC).toBe('cross')
    expect(result.current.leverages.BTCUSDC).toBe(1)
  })
})

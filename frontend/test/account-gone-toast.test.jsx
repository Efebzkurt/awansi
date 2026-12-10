import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

const empty = () => Promise.resolve({ ok: true, json: async () => ({}) })
vi.mock('../src/shared/api/account.js', () => ({
  fetchBalances: empty, fetchExchanges: empty, fetchLeverage: empty, fetchPositions: empty,
  connectExchange: empty, mintHyperliquidAgent: empty, approveHyperliquidAgent: empty,
  setMarginType: empty, setLeverage: empty, verifyExchange: empty, disconnectExchange: empty,
  selectVenue: empty, reportObserved: empty, fetchMarginTypes: empty,
}))
vi.mock('../src/shared/api/orders.js', () => ({ listOrders: empty }))

const { useAccount } = await import('../src/features/account/useAccount.js')

afterEach(cleanup)

// The daemon drops a socket to public data when the account's row is gone
// under an open tab. There is no sign-in on a local terminal, so the toast
// asked for one that does not exist; a reload is what brings the account back.
describe('the account going away under an open tab', () => {
  it('says to reload, not to sign in', () => {
    const { result } = renderHook(() => useAccount({ authed: true, venue: 'hyperliquid' }))
    act(() => { result.current.onMessage({ t: 'auth', auth: { authed: false } }) })
    const said = result.current.toasts.map((t) => `${t.title} ${t.detail || ''}`).join(' | ')
    expect(said).toMatch(/Reload the page/)
    expect(said).not.toMatch(/Sign/i)
  })
})

import { describe, it, expect } from 'vitest'
import { collateralFor } from '../src/shared/lib/money.js'

const manual = {
  venue: 'hyperliquid', asset: 'USDC', equity: 130, free: 80,
  assets: [{ asset: 'USDC', free: 80, used: 20, total: 100 }],
  dexes: [{ dex: '', equity: 100, free: 80 }, { dex: 'xyz', equity: 30, free: 20 }],
}

describe('what an xyz order can draw on', () => {
  // On a manual account xyz is a purse of its own: sized against the main
  // balance, a Tesla ticket offered 80 that the venue would refuse.
  it('is xyz own purse on a manual account', () => {
    expect(collateralFor(manual, 'USDC', 'xyz').free).toBe(20)
    expect(collateralFor(manual, 'USDC', '').free).toBe(80)
  })

  it('is nothing on an exchange nothing was moved to', () => {
    expect(collateralFor(manual, 'USDC', 'flx').free).toBe(0)
  })

  // No cross wallet is reported for xyz apart, so a cross liquidation there is
  // left unestimated rather than worked from the main account's.
  it('carries no cross wallet', () => {
    expect(collateralFor(manual, 'USDC', 'xyz').crossWallet).toBeUndefined()
  })

  it('falls back to the sheet before the split has been read', () => {
    const unread = { ...manual, dexes: null }
    expect(collateralFor(unread, 'USDC', 'xyz').free).toBe(80)
  })
})

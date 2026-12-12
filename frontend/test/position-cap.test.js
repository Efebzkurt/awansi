import { describe, expect, it } from 'vitest'
import { positionCap } from '../src/features/ticket/SizeLine.jsx'

// A margin table's top rung has no ceiling, which the server sends as the
// largest number a float holds. The leverage dialog printed it on XRP on
// Hyperliquid: "Max Allowed 179,760,313,486,231,570,000,... USDC at 10x".
describe('the largest position the exchange allows', () => {
  it('reads a capped rung', () => {
    const tiers = [{ max_notional: 40_000_000, max_leverage: 20 }, { max_notional: 1.7976931348623157e308, max_leverage: 10 }]
    expect(positionCap(tiers, 20)).toBe(40_000_000)
  })

  it('says nothing for a rung without a ceiling', () => {
    const tiers = [{ max_notional: 40_000_000, max_leverage: 20 }, { max_notional: 1.7976931348623157e308, max_leverage: 10 }]
    expect(positionCap(tiers, 10)).toBe(0)
  })
})

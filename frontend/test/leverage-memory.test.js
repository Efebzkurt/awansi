import { beforeEach, describe, expect, it } from 'vitest'
import { recallLeverage, rememberLeverage } from '../src/features/account/leverageMemory.js'

// The ceilings each venue last reported, and the default multiplier the ticket
// remembers, used to share one storage key in two formats. Each write threw
// away the other.
describe('remembered leverage ceilings', () => {
  beforeEach(() => localStorage.clear())

  it('reads back what it wrote', () => {
    rememberLeverage('hyperliquid', { BTCUSDT: 125 })
    expect(recallLeverage('hyperliquid')).toEqual({ BTCUSDT: 125 })
  })

  it('leaves the ticket\'s default multiplier alone', () => {
    localStorage.setItem('tb.leverage.v1', '25')
    rememberLeverage('hyperliquid', { BTCUSDT: 125 })
    expect(localStorage.getItem('tb.leverage.v1')).toBe('25')
    expect(recallLeverage('hyperliquid')).toEqual({ BTCUSDT: 125 })
  })

  it('is not confused by a default stored under the old key', () => {
    localStorage.setItem('tb.leverage.v1', '25')
    expect(recallLeverage('hyperliquid')).toBeNull()
  })
})

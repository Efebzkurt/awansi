import { beforeEach, describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useLeverage } from '../src/app/hooks/useLeverage.js'

// A market the exchange has not reported a leverage for takes the last one
// picked anywhere. That was 20x from XRP when TRX was opened on Hyperliquid,
// where TRX allows 10x, and every order from the ticket was refused for it.
describe('the ticket leverage on a market with a lower ceiling', () => {
  beforeEach(() => localStorage.clear())
  const account = { venue: 'hyperliquid', leverages: {}, setLeverage: async () => {}, toast: () => {} }

  it('is held to the ceiling', () => {
    localStorage.setItem('tb.leverage.v1', '20')
    const { result } = renderHook(() => useLeverage(account, 'TRXUSDC', 10))
    expect(result.current.leverage).toBe(10)
  })

  it('is left alone under it, and without a known ceiling', () => {
    localStorage.setItem('tb.leverage.v1', '5')
    expect(renderHook(() => useLeverage(account, 'TRXUSDC', 10)).result.current.leverage).toBe(5)
    localStorage.setItem('tb.leverage.v1', '20')
    expect(renderHook(() => useLeverage(account, 'TRXUSDC', 0)).result.current.leverage).toBe(20)
  })
})

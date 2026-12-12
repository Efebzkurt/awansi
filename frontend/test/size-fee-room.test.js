/**
 * 100% is a size the venue takes.
 *
 * It was free margin times leverage, a size whose margin was every cent free
 * with its fee then paid out of nothing. On 2026-12-07 a Propr breakout at
 * 100% and 2x, 0.2016 BTC at 47,406 on about 4,780 free, was refused at its
 * level with "insufficient balance" four times over.
 */
import { describe, expect, it } from 'vitest'
import { affordableAt } from '../src/features/ticket/SizeLine.jsx'

const TAKER = 0.0005

describe('affordableAt', () => {
  it('leaves the margin and the fee inside what is free, with room for the fill', () => {
    for (const [free, lev] of [[4780, 2], [100, 10], [2415.1, 40], [50, 1]]) {
      const n = affordableAt(free, lev)
      const needs = n / lev + n * TAKER
      expect(needs).toBeLessThan(free)
      // And a fill 0.2% worse still fits.
      expect((n * 1.002) / lev + n * 1.002 * TAKER).toBeLessThanOrEqual(free + 1e-9)
    }
  })

  it('sizes the Propr breakout that was refused under what was free', () => {
    const n = affordableAt(4780, 2)
    expect(n).toBeLessThan(0.2016 * 47406)
    expect(n / 2 + n * TAKER).toBeLessThan(4780)
  })

  it('is nothing with nothing free', () => {
    expect(affordableAt(0, 10)).toBe(0)
    expect(affordableAt(undefined, 10)).toBe(0)
  })
})

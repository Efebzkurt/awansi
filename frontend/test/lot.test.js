/**
 * A size the venue can actually hold.
 *
 * A market traded in lots of 0.001 takes 0.001909 as 0.001. Every
 * figure this terminal shows about an order is derived from the size, and one
 * that is not on the step makes all of them wrong by whatever the exchange
 * trimmed, silently, because the venue accepts the order and fills the lesser
 * amount.
 */
import { describe, it, expect } from 'vitest'
import { toLot, sameLot } from '../src/features/ticket/lot.js'

describe('toLot', () => {
  it('floors to the step', () => {
    expect(toLot(0.001909, 0.001)).toBeCloseTo(0.001, 12)
    expect(toLot(0.0019, 0.0001)).toBeCloseTo(0.0019, 12)
    expect(toLot(137, 1)).toBe(137)
  })

  // Down, never up. A size rounded up is one the venue trims, and then the
  // margin, the risk and the P&L on screen are all figures for an order that
  // was never placed.
  it('never rounds up', () => {
    for (const [q, s] of [[0.0019, 0.001], [0.999, 1], [19.9, 10]]) {
      expect(toLot(q, s), `${q}/${s}`).toBeLessThanOrEqual(q)
    }
  })

  // A size already on the step must come back unchanged, and in binary floating
  // point that is not free: 4.3 / 0.1 is 42.99999999999999 and 0.0049 / 0.0001
  // is 48.99999999999999, so a floor without the epsilon answers one lot short
  // on both. Ninety-eight of the first two thousand lots of 0.1 are like this.
  it('is exact on the steps themselves', () => {
    for (const step of [0.1, 0.001, 0.0001]) {
      for (let i = 1; i <= 500; i++) {
        const q = i * step
        expect(toLot(q, step), `${q} / ${step}`).toBeCloseTo(q, 12)
      }
    }
  })

  it('is the size itself when the venue did not say what its step is', () => {
    expect(toLot(0.001909, 0)).toBe(0.001909)
    expect(toLot(0.001909, undefined)).toBe(0.001909)
  })

  it('says nothing about a size that is not one', () => {
    expect(toLot(0, 0.001)).toBe(0)
    expect(toLot(-1, 0.001)).toBe(-1)
  })
})

describe('sameLot', () => {
  // The check that stops an amendment the exchange answers with "no need to
  // modify the order", true, and not something to put in front of somebody
  // who has just typed a new size.
  it('is the same order when the venue cannot hold the difference', () => {
    expect(sameLot(0.001, 0.001, 0.001)).toBe(true)
    expect(sameLot(0.001, 0.0012, 0.001)).toBe(true)
  })

  it('is a different one at a lot apart', () => {
    expect(sameLot(0.001, 0.002, 0.001)).toBe(false)
    expect(sameLot(0.002, 0.001, 0.001)).toBe(false)
  })

  it('falls back to an exact comparison with no step', () => {
    expect(sameLot(0.001, 0.001, 0)).toBe(true)
    expect(sameLot(0.001, 0.0011, 0)).toBe(false)
  })
})

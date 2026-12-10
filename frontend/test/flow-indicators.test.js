/**
 * The funding rate the venue settled, read onto each bar.
 *
 * A bar before the first settlement it was given reads nothing, never zero.
 */
import { describe, expect, it } from 'vitest'
import { settledFunding } from '../src/features/chart/lib/indicators.js'

describe('the settled funding rate on each bar', () => {
  const H = 3600000
  // Hourly bars from 00:00; settlements at 00:00 and 08:00, the first stamped
  // a few milliseconds late the way a venue can stamp them.
  const events = [{ t: 4, r: 0.0001 }, { t: 8 * H, r: -0.00005 }]
  const closeAt = (i) => (i + 1) * H

  it('reads each settlement from the bar it landed in until the next', () => {
    const got = settledFunding(events, 10, closeAt)
    expect(got[0]).toBeCloseTo(0.01, 12)
    expect(got[7]).toBeCloseTo(0.01, 12)
    expect(got[8]).toBeCloseTo(-0.005, 12)
    expect(got[9]).toBeCloseTo(-0.005, 12)
  })

  it('puts a settlement stamped on a close into the bar that opens then', () => {
    const got = settledFunding([{ t: 2 * H, r: 0.0002 }], 4, closeAt)
    expect(got[1]).toBeNaN()
    expect(got[2]).toBeCloseTo(0.02, 12)
  })

  it('reads nothing before the first settlement it holds', () => {
    const got = settledFunding([{ t: 5 * H + 1, r: 0.0001 }], 6, closeAt)
    expect([...got.slice(0, 5)].every(Number.isNaN)).toBe(true)
  })

  it('reads nothing at all without a history', () => {
    expect([...settledFunding(null, 3, closeAt)].every(Number.isNaN)).toBe(true)
  })
})

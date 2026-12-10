/**
 * The empty space to the right of the newest bar.
 *
 * A chart can be panned into it and drawn in, so every slot out there needs a
 * time, and on a range series there is no step to work one out with. Both
 * directions have to agree, or a drawing dropped in the space comes back
 * somewhere else.
 */
import { describe, expect, it } from 'vitest'
import { barTime, indexAtTime } from '../src/features/market/series.ts'

// A range series: bars carry their own times, five minutes apart here.
const GAP = 300_000
function ranged(n = 40, t0 = 1_700_000_000_000) {
  const times = new Float64Array(n)
  for (let i = 0; i < n; i++) times[i] = t0 + i * GAP
  return { n, t0, times, step: 0, close: new Float64Array(n) }
}

// A timed series has a step and has always extrapolated.
const timed = { n: 40, t0: 1_700_000_000_000, step: GAP, times: null }

describe('barTime past the newest bar', () => {
  it('projects at the rate bars have been closing', () => {
    const s = ranged()
    const last = s.times[s.n - 1]
    expect(barTime(s, s.n - 1)).toBe(last)
    expect(barTime(s, s.n)).toBe(last + GAP)
    expect(barTime(s, s.n + 9)).toBe(last + 10 * GAP)
  })

  // Two anchors dropped in the empty space used to be the same anchor, which is
  // what stopped the measure tool from reaching to the right of the market.
  it('gives two slots out there two different times', () => {
    const s = ranged()
    expect(barTime(s, s.n + 1)).not.toBe(barTime(s, s.n + 6))
  })

  it('still clamps before the first bar, where there is history and not space', () => {
    const s = ranged()
    expect(barTime(s, -5)).toBe(s.times[0])
  })

  it('leaves a timed series alone', () => {
    expect(barTime(timed, timed.n)).toBe(timed.t0 + timed.n * GAP)
  })

  it('answers something usable for a series of one bar', () => {
    const s = ranged(1)
    expect(barTime(s, 5)).toBe(s.times[0])
  })
})

describe('indexAtTime past the newest bar', () => {
  it('is the inverse of the projection, so a drawing lands where it was put', () => {
    const s = ranged()
    for (const slots of [1, 4, 12]) {
      const t = barTime(s, s.n - 1 + slots)
      expect(indexAtTime(s, t), `${slots} slots out`).toBeCloseTo(s.n - 1 + slots, 6)
    }
  })

  it('still answers within the series by search', () => {
    const s = ranged()
    expect(indexAtTime(s, s.times[7])).toBe(7)
    expect(indexAtTime(s, s.times[0] - 1)).toBe(0)
  })
})

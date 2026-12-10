import { describe, expect, it } from 'vitest'
import { belowOrAbove, besideBox, fit } from '../src/shared/lib/place.js'
import { rangeOptions } from '../src/features/chart/lib/rangespan.js'

/**
 * Where a fixed panel goes, the one answer every popover here shares.
 */
describe('fit', () => {
  it('keeps a start that fits', () => expect(fit(100, 50, 800)).toBe(100))
  it('pulls one that runs off the far end back in', () => expect(fit(780, 50, 800)).toBe(742))
  it('never goes past the near edge', () => expect(fit(-20, 50, 800)).toBe(8))
})

describe('besideBox', () => {
  it('prefers the left when asked, and the right otherwise', () => {
    expect(besideBox(300, 400, 100, 1000, 8, 8, 'left')).toBe(192)
    expect(besideBox(300, 400, 100, 1000)).toBe(408)
  })

  it('takes the other side when the preferred one has no room', () => {
    expect(besideBox(50, 150, 100, 1000, 8, 8, 'left')).toBe(158)
  })
})

describe('belowOrAbove', () => {
  it('opens below when it fits', () => expect(belowOrAbove(100, 120, 200, 800)).toBe(126))
  it('opens above when below does not fit', () => expect(belowOrAbove(600, 620, 200, 800)).toBe(394))
  it('pins inside the window when neither fits', () => expect(belowOrAbove(100, 120, 700, 760)).toBe(52))
})

describe('the range rows of the bar-size select', () => {
  it('are spans in ticks, shown as money, grouped apart from the clock', () => {
    const rows = rangeOptions('5m', 79200, 0.1)
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.value).toMatch(/^\d+r$/)
      expect(r.label).toMatch(/^\$[\d.]+$/)
      expect(r.button).toBe(`Range - ${r.label}`)
      expect(r.group).toBe('range')
    }
  })

  it('carry the span the chart is on when it is not a rung', () => {
    const rows = rangeOptions('123r', 79200, 0.1)
    expect(rows.map((r) => r.value)).toContain('123r')
    expect(rows.find((r) => r.value === '123r').button).toBe('Range - $12.3')
  })
})

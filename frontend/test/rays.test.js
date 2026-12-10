/**
 * The two rays that are locked to an axis.
 *
 * A horizontal ray runs forward from where it was put and a vertical one runs
 * up, always, the direction is not something the drawing carries, so the
 * painter and the hit test both have to arrive at it from the tool alone.
 */
import { describe, expect, it } from 'vitest'
import { TOOLS, hit, toolPoints } from '../src/features/chart/lib/drawings.js'

// A chart 400 wide and 200 tall, one pixel per unit of time and price, with
// price counted downward the way a screen does.
const map = {
  x: (t) => t,
  y: (p) => 200 - p,
  plot: { x: 0, y: 0, w: 400, h: 200 },
}

const at = (t, p) => ({ t, p })
const ray = (tool, t, p) => ({ id: 'r', tool, a: at(t, p), b: at(t, p) })

describe('a horizontal ray', () => {
  const d = ray('hray', 200, 100)   // anchored mid-chart, at y = 100

  it('is there to the right of where it was put', () => {
    expect(hit(d, 260, 100, map)).toBe(true)
    expect(hit(d, 399, 100, map)).toBe(true)
  })

  it('is not there to the left of it, which is the past', () => {
    expect(hit(d, 140, 100, map)).toBe(false)
    expect(hit(d, 1, 100, map)).toBe(false)
  })

  it('is not there above or below its own price', () => {
    expect(hit(d, 260, 60, map)).toBe(false)
  })
})

describe('a vertical ray', () => {
  const d = ray('vray', 200, 100)   // anchored mid-chart, at x = 200

  it('is there above where it was put', () => {
    expect(hit(d, 200, 60, map)).toBe(true)
    expect(hit(d, 200, 1, map)).toBe(true)
  })

  it('is not there below it', () => {
    expect(hit(d, 200, 140, map)).toBe(false)
    expect(hit(d, 200, 199, map)).toBe(false)
  })
})

describe('both', () => {
  // The direction was the whole of what the second click decided.
  it('are placed with one click now', () => {
    expect(toolPoints('hray')).toBe(1)
    expect(toolPoints('vray')).toBe(1)
    // And the tools that genuinely span two points still take two.
    expect(toolPoints('trend')).toBe(2)
    expect(toolPoints('ray')).toBe(2)
  })

  it('keep their shortcuts clear of the order keys', () => {
    for (const t of TOOLS) {
      if (!t.key) continue
      expect(t.key.startsWith('alt+'), t.id).toBe(true)
    }
  })

  // Stored by a build that took a direction from a second click, and pointing
  // the wrong way in it.
  it('ignore a second point that disagrees', () => {
    const old = { id: 'r', tool: 'hray', a: at(200, 100), b: at(20, 100) }
    expect(hit(old, 260, 100, map)).toBe(true)
    expect(hit(old, 140, 100, map)).toBe(false)
  })
})

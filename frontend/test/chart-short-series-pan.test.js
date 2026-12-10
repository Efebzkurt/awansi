import { describe, expect, it } from 'vitest'
import { clampView } from '../src/features/chart/engine/view.js'
import { OPEN_BARS } from '../src/features/chart/engine/layout.js'

// A market listed a few weeks ago has a few dozen daily candles. Its chart opens
// at the width every chart opens at, and panning it must not change that: it
// used to snap to as many bars as the market had, so the first drag on ANT's
// daily chart zoomed it in sevenfold, and the wheel could not zoom back out.
describe('panning a market with little history', () => {
  const n = 25

  it('keeps the width the chart opened at', () => {
    const v = clampView(-3, OPEN_BARS, n)
    expect(v.count).toBe(OPEN_BARS)
    expect(v.start).toBe(-3)
  })

  it('lets the wheel zoom back out to that width after zooming in', () => {
    expect(clampView(0, 40, n).count).toBe(40)
    expect(clampView(0, OPEN_BARS, n).count).toBe(OPEN_BARS)
    expect(clampView(0, OPEN_BARS * 3, n).count).toBe(OPEN_BARS)
  })

  it('keeps every bar on screen while it slides', () => {
    // Dragged far left: the first bar stops at the left edge.
    expect(clampView(500, OPEN_BARS, n).start).toBe(0)
    // Dragged far right: the newest bar stops where a following chart puts it.
    expect(clampView(-5000, OPEN_BARS, n).start).toBeCloseTo(n - OPEN_BARS * 0.88)
  })

  it('leaves both places a chart opens at where they are', () => {
    // A timed chart opens on its first bar, a range chart with its newest at 88%.
    expect(clampView(0, OPEN_BARS, n).start).toBe(0)
    expect(clampView(n - OPEN_BARS * 0.88, OPEN_BARS, n).start).toBeCloseTo(n - OPEN_BARS * 0.88)
  })

  it('still lets a long market zoom out to all of its history', () => {
    expect(clampView(0, 4000, 5000).count).toBe(4000)
  })
})

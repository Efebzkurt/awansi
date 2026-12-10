import { describe, expect, it } from 'vitest'
import { captionY } from '../src/features/chart/engine/layout.js'

// The bare caption of a level with nothing to act on, EST LIQ and AVG.
// Found live on a short DOGEUSDT pane: a liquidation far below the visible
// prices was pinned to the bottom edge and written over the TP's box.
describe('captionY', () => {
  const plot = { y: 10, h: 200 }
  const inside = (y) => y >= plot.y && y <= plot.y + plot.h

  it('writes the caption just above its line', () => {
    const y = captionY(100, plot)
    expect(y).toBeLessThan(100)
    expect(y).toBeGreaterThanOrEqual(100 - 11)
  })

  it('keeps the caption of a level at either edge inside the plot', () => {
    expect(inside(captionY(plot.y, plot))).toBe(true)
    expect(inside(captionY(plot.y + plot.h, plot))).toBe(true)
  })

  it('writes nothing for a level off the chart', () => {
    expect(captionY(plot.y - 1, plot)).toBe(null)
    expect(captionY(plot.y + plot.h + 1, plot)).toBe(null)
    expect(captionY(-500, plot)).toBe(null)
    expect(captionY(Number.NaN, plot)).toBe(null)
  })
})

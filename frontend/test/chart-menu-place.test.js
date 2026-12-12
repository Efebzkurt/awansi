import { describe, expect, it } from 'vitest'
import { menuPlace } from '../src/features/chart/overlays/ChartMenu.jsx'

// The right-click menu was placed inside the chart, and a chart shorter than
// the menu cut its last items off: opened low on the top chart of two, the
// closes were under the bottom chart. It is placed on the window now.
describe('where the chart menu opens', () => {
  const W = 1500, H = 1000, w = 160, h = 220

  it('hangs from the point it was opened at when there is room below', () => {
    expect(menuPlace(600, 300, w, h, W, H)).toEqual({ left: 600, top: 300 })
  })

  it('is lifted over the point, not cut off, when the room is above', () => {
    // Opened 30 px above the bottom of the window: below would run past it.
    expect(menuPlace(600, 970, w, h, W, H)).toEqual({ left: 600, top: 970 - h })
  })

  it('stays inside the window at its right edge', () => {
    expect(menuPlace(1480, 300, w, h, W, H).left).toBe(W - w - 8)
  })
})

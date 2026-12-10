import { describe, it, expect } from 'vitest'
import { scalePills } from '../src/features/chart/engine/scalePills.js'

// Just enough of a chart to place pills on: no bars, no indicators, a plot
// 400px tall and a straight price-to-y.
const base = {
  bars: { n: 0 }, vwap: null, ind: { mas: [] }, indicators: {}, sessionRows: [],
  resting: [], entryDrag: 0, plot: { x: 0, y: 0, w: 600, h: 400 }, priceW: 60,
  toY: (p) => 400 - (p - 100),
}

const labels = (pills) => pills.map((p) => p.label).sort()

describe('the levels on the price scale', () => {
  // The entry was named on the scale and the two levels it is measured to were
  // not, so zoomed in on the entry the target and stop went off the screen
  // with nothing out there saying where they were.
  it('names the target and the stop beside the entry', () => {
    const pills = scalePills({ ...base, position: { entry: 300, tp: 350, sl: 250, pending: false } })
    expect(labels(pills)).toEqual(['ENT', 'SL', 'TP'])
  })

  it('leaves out a level the trade does not have', () => {
    const pills = scalePills({ ...base, position: { entry: 300, tp: 350, sl: 0, pending: false } })
    expect(labels(pills)).toEqual(['ENT', 'TP'])
  })
})

/**
 * Where the cross that removes a selected drawing goes.
 *
 * A horizontal line or ray runs out to the right edge of the plot, so its cross
 * sits there, and stays there however the chart is panned. It used to sit
 * beside the anchor, wherever the line was clicked down, and slide with the bars.
 */
import { describe, expect, it } from 'vitest'
import { crossAt } from '../src/features/chart/lib/drawings.js'

const plot = { x: 0, y: 0, w: 400, h: 200 }
// One pixel per unit of time and price, panned by `pan` pixels.
const mapAt = (pan) => ({ x: (t) => t - pan, y: (p) => 200 - p, plot })

const at = (t, p) => ({ t, p })

describe('the cross on a horizontal line', () => {
  for (const tool of ['hline', 'hray']) {
    it(`is at the right edge of the plot on a ${tool}, above the line`, () => {
      const d = { id: 'h', tool, a: at(150, 100), b: at(150, 100) }
      expect(crossAt(d, mapAt(0), plot)).toEqual({ x: 347, y: 84 })
    })

    it(`does not move when the chart is panned under a ${tool}`, () => {
      const d = { id: 'h', tool, a: at(150, 100), b: at(150, 100) }
      expect(crossAt(d, mapAt(120), plot)).toEqual(crossAt(d, mapAt(0), plot))
    })
  }
})

describe('the cross on a fib', () => {
  it('is at the right edge, above its top line, wherever the chart is panned', () => {
    const d = { id: 'f', tool: 'fib', a: at(100, 50), b: at(200, 150) }
    expect(crossAt(d, mapAt(0), plot)).toEqual({ x: 347, y: 34 })
    expect(crossAt(d, mapAt(90), plot)).toEqual({ x: 347, y: 34 })
  })
})

describe('the cross on a two point drawing', () => {
  it('stays beside its right-hand anchor', () => {
    const d = { id: 't', tool: 'trend', a: at(100, 100), b: at(200, 150) }
    expect(crossAt(d, mapAt(0), plot)).toEqual({ x: 212, y: 34 })
  })
})

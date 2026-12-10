/**
 * The magnet pulls the crosshair onto the candle too.
 *
 * Before this the magnet moved only the anchor a click put down, so the
 * crosshair read one price and the line landed on another.
 */
import { describe, expect, it } from 'vitest'
import { crosshairAt } from '../src/features/chart/engine/paint/crosshair.js'
import { nearestOHLC } from '../src/features/chart/engine/geometry.js'

// Two bars, and 1 price a pixel, upside down like a screen.
const bars = {
  n: 2,
  open: [100, 110], high: [120, 130], low: [90, 105], close: [110, 125],
}
const plot = { x: 0, y: 0, w: 500, h: 900 }
const S = (cursor, magnet) => ({
  bars, plot, magnet, cursor,
  toY: (p) => 1000 - p,
  toPrice: (y) => 1000 - y,
})

describe('nearestOHLC', () => {
  it('picks the nearest of the four', () => {
    expect(nearestOHLC(bars, 0, 118)).toBe(120)
    expect(nearestOHLC(bars, 0, 94)).toBe(90)
    expect(nearestOHLC(bars, 1, 111)).toBe(110)
  })

  it('has nothing to pull to off the series', () => {
    expect(nearestOHLC(bars, 2, 100)).toBeNull()
    expect(nearestOHLC(bars, -1, 100)).toBeNull()
  })
})

describe('the crosshair', () => {
  it('sits on the candle price nearest the pointer with the magnet on', () => {
    // The pointer at 1000 - 882 = 118, over bar 0: the high, 120.
    expect(crosshairAt(S({ x: 10, y: 882, i: 0.4 }, true))).toEqual({ y: 880, price: 120 })
  })

  it('stays on the pointer with the magnet off', () => {
    expect(crosshairAt(S({ x: 10, y: 882, i: 0.4 }, false))).toEqual({ y: 882, price: 118 })
  })

  it('stays on the pointer past the newest bar, where a click would too', () => {
    expect(crosshairAt(S({ x: 10, y: 882, i: 3.2 }, true))).toEqual({ y: 882, price: 118 })
  })

  it('stays on the pointer below the price pane', () => {
    const at = crosshairAt(S({ x: 10, y: 950, i: 0.4 }, true))
    expect(at.y).toBe(950)
  })
})

/**
 * Level lines land on whole device pixels.
 *
 * The chart's canvas is scaled by devicePixelRatio. At 125% a 1.5px line is
 * 1.875 device pixels, and drawn wherever its price fell it straddled pixel
 * rows at a different fraction for every line: one level crisp and bright, the
 * next spread over three rows at half strength. A dozen horizontal lines of one
 * colour and one width read as a dozen different weights.
 */
import { describe, it, expect } from 'vitest'
import { paint } from '../src/features/chart/lib/drawings.js'

const DPRS = [1, 1.25, 1.5, 1.75, 2, 2.5]

// A context that keeps what each stroke would have put on the screen.
function recorder(dpr) {
  const strokes = []
  let path = []
  return {
    strokes,
    getTransform: () => ({ a: dpr, d: dpr }),
    save() {}, restore() {}, clip() {}, rect() {}, fillText() {},
    setLineDash() {}, fillRect() {}, strokeRect() {},
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    stroke() { strokes.push({ path, width: this.lineWidth }) },
  }
}

const plot = { x: 0, y: 0, w: 500, h: 400 }
const map = { plot, x: (t) => t, y: (p) => p, dp: 2 }

// Where the line's two edges sit, in device pixels, across the line.
function edges(s, dpr, axis) {
  const at = s.path[0][axis]
  return [(at - s.width / 2) * dpr, (at + s.width / 2) * dpr]
}

const whole = (v) => Math.abs(v - Math.round(v)) < 1e-6

describe('axis-aligned drawings', () => {
  for (const [tool, axis] of [['hline', 1], ['hray', 1], ['vline', 0], ['vray', 0]]) {
    it(`${tool} edges are whole device pixels at every price and scale`, () => {
      for (const dpr of DPRS) {
        const widths = new Set()
        for (const at of [100, 100.13, 100.4, 100.5, 100.77, 131.897, 312.653]) {
          for (const width of [1, 1.5, 2, 3, 4]) {
            const g = recorder(dpr)
            const d = { tool, width, a: { t: at, p: at }, b: { t: at, p: at } }
            paint(g, d, map)
            const s = g.strokes[0]
            const [lo, hi] = edges(s, dpr, axis)
            expect(whole(lo) && whole(hi), `${tool} dpr ${dpr} at ${at} width ${width}: ${lo}..${hi}`).toBe(true)
            if (width === 1.5) widths.add(Math.round((hi - lo) * 1000))
          }
        }
        // The same width is the same number of pixels wherever the line is.
        expect(widths.size, `${tool} dpr ${dpr}`).toBe(1)
      }
    })
  }

  it('keeps a thin line visible on any screen', () => {
    const g = recorder(1.25)
    paint(g, { tool: 'hline', width: 0.5, a: { t: 0, p: 50.3 }, b: { t: 0, p: 50.3 } }, map)
    expect(g.strokes[0].width * 1.25).toBeGreaterThanOrEqual(1)
  })
})

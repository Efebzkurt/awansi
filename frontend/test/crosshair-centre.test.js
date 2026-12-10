/**
 * The crosshair's vertical runs down the middle of the candle under it.
 *
 * It was placed by rounding to a CSS pixel and letting the canvas scale that,
 * while the candles are laid out in device pixels by candleColumns. The two
 * disagreed by up to a pixel, more on a scaled display, which beside a thin
 * candle is plainly off centre: right when zoomed in, wrong when zoomed out.
 * This paints the crosshair onto a canvas that only records strokes and checks
 * the vertical against the candle's own wick, at every zoom and scale.
 */
import { describe, it, expect } from 'vitest'
import { paintCrosshair } from '../src/features/chart/engine/paint/crosshair.js'
import { candleColumns } from '../src/features/chart/engine/paint/candles.js'

const DPRS = [1, 1.25, 1.5, 2]
const SLOTS = []
for (let bw = 2; bw <= 40; bw += 0.83) SLOTS.push(bw)

// A canvas that remembers each stroked path and the line width it had.
function recorder() {
  const strokes = []
  let path = []
  return {
    strokes,
    save() {}, restore() {}, setLineDash() {},
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    stroke() { strokes.push({ path, width: this.lineWidth }) },
    fillRect() {}, fillText() {},
    measureText: () => ({ width: 7 }),
    lineWidth: 1, globalAlpha: 1, fillStyle: '', strokeStyle: '', textAlign: '',
  }
}

// The vertical segment, in whatever path it was stroked: a move and a line at
// the same x, down the height of the plot.
function verticalOf(g) {
  for (const st of g.strokes) {
    for (let k = 0; k + 1 < st.path.length; k += 2) {
      const [a, b] = [st.path[k], st.path[k + 1]]
      if (a[0] === b[0] && a[1] !== b[1]) return { path: [a, b], width: st.width }
    }
  }
  return null
}

describe('the crosshair', () => {
  it('sits on the wick of the candle under it at every zoom and scale', () => {
    for (const dpr of DPRS) {
      for (const bw of SLOTS) {
        for (const offset of [0, 0.3, 0.5, 0.77]) {
          const g = recorder()
          const toX = (i) => 40 + offset + i * bw
          paintCrosshair(g, {
            bars: { n: 50, step: 60000, t0: 0, times: null },
            size: { w: 800, h: 400 },
            plot: { x: 0, y: 0, w: 700, h: 360 },
            bw, toX, dpr,
            toPrice: () => 100, priceW: 60, dp: 2,
            cursor: { inPlot: true, i: 7.4, y: 120 },
          })
          const v = verticalOf(g)
          expect(v, 'no vertical drawn').toBeTruthy()
          const col = candleColumns(toX(7) + bw / 2, 1, dpr)
          const want = (col.wickLeft + col.wickW / 2) / dpr
          expect(v.path[0][0], `dpr ${dpr} bw ${bw.toFixed(2)} offset ${offset}`).toBeCloseTo(want, 6)
          expect(v.width).toBeCloseTo(col.wickW / dpr, 6)
        }
      }
    }
  })
})

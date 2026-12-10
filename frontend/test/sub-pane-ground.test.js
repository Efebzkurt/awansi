import { describe, expect, it } from 'vitest'
import { paintOscillatorPanes } from '../src/features/chart/engine/paint/oscillators.js'
import { SUB_GAP } from '../src/features/chart/engine/layout.js'
import { T } from '../src/features/chart/lib/theme'

/**
 * The oscillator panes paint their own ground.
 *
 * They were drawn straight over whatever the price chart had already put on
 * the canvas, and the overlays are not all clipped to the price plot, so an EMA
 * heading off the bottom of the chart was drawn right across the RSI under it.
 */

// A context that records what is filled, and with what, in order.
function recorder() {
  const calls = []
  const ctx = {
    fillStyle: '',
    fillRect(x, y, w, h) { calls.push({ op: 'fill', style: this.fillStyle, x, y, w, h }) },
    stroke() { calls.push({ op: 'stroke' }) },
    measureText: (s) => ({ width: String(s).length * 6 }),
  }
  const noop = () => {}
  for (const k of ['save', 'restore', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'setLineDash', 'fillText']) ctx[k] = noop
  return { ctx, calls }
}

describe('an oscillator pane', () => {
  it('is filled with the chart ground, full width, before anything is drawn in it', () => {
    const { ctx, calls } = recorder()
    const n = 20
    const size = { w: 900, h: 520 }
    const rects = [
      { key: 'rsi', x: 8, y: 300, w: 800, h: 96 },
      { key: 'macd', x: 8, y: 406, w: 800, h: 88 },
    ]
    const spec = (key) => ({ key, lines: [Array.from({ length: n }, (_, i) => 40 + i)], fixed: [0, 100], guides: [30, 70], label: key })
    paintOscillatorPanes(ctx, {
      bars: { n }, size, bw: 6, firstVisible: 0, lastVisible: n - 1, toX: (i) => i * 6,
      ind: { oscs: [spec('rsi'), spec('macd')] }, subRects: rects, pickedInd: null,
      legendRef: { current: [] },
    })

    const firstStroke = calls.findIndex((c) => c.op === 'stroke')
    const grounds = calls.slice(0, firstStroke).filter((c) => c.op === 'fill' && c.style === T.bg)
    for (const r of rects) {
      const covers = grounds.some((f) => f.x <= 0 && f.x + f.w >= size.w
        && f.y <= r.y - SUB_GAP && f.y + f.h >= r.y + r.h)
      expect(covers, `${r.key} has its own ground`).toBe(true)
    }
  })
})

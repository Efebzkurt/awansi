/**
 * Where a candle's wick and body land, in device pixels.
 *
 * A wick that sits a pixel off the middle of its body throws no error; it just
 * looks like a rendering fault at some zoom levels and not others, and only on
 * some screens. Wick and body are each snapped to whole device pixels, so they
 * share a centre only when their widths have the same parity. These walk every
 * zoom the chart can reach on the scale factors Windows and Macs ship with.
 */
import { describe, it, expect } from 'vitest'
import { candleBody, candleColumns, candleStyle, paintCandles } from '../src/features/chart/engine/paint/candles.js'
import { T } from '../src/features/chart/lib/theme.js'

const DPRS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3]
const SLOTS = []
for (let bw = 1; bw <= 80; bw += 0.37) SLOTS.push(bw)

describe('candleColumns', () => {
  it('centres the body on the wick at every slot width and scale', () => {
    for (const dpr of DPRS) {
      for (const bw of SLOTS) {
        for (const cx of [100, 100.3, 100.5, 100.77]) {
          const c = candleColumns(cx, bw * 0.72, dpr)
          const left = c.wickLeft - c.bodyLeft
          const right = c.bodyLeft + c.bodyW - (c.wickLeft + c.wickW)
          expect(right, `dpr ${dpr} bw ${bw} cx ${cx}`).toBe(left)
        }
      }
    }
  })

  it('lands every edge on a whole device pixel', () => {
    for (const dpr of DPRS) {
      for (const bw of SLOTS) {
        const c = candleColumns(123.4, bw * 0.72, dpr)
        for (const v of [c.wickLeft, c.wickW, c.bodyLeft, c.bodyW]) {
          expect(Number.isInteger(v), `dpr ${dpr} bw ${bw}`).toBe(true)
        }
      }
    }
  })

  it('keeps the wick at least one device pixel and as wide as one CSS pixel allows', () => {
    expect(candleColumns(50, 10, 1).wickW).toBe(1)
    expect(candleColumns(50, 10, 1.5).wickW).toBe(1)
    expect(candleColumns(50, 10, 2).wickW).toBe(2)
    expect(candleColumns(50, 10, 3).wickW).toBe(3)
  })

  it('stays within a device pixel of the asked body width', () => {
    for (const dpr of DPRS) {
      for (const bw of SLOTS) {
        const want = bw * 0.72 * dpr
        const c = candleColumns(80, bw * 0.72, dpr)
        if (want < c.wickW) continue
        expect(Math.abs(c.bodyW - want), `dpr ${dpr} bw ${bw}`).toBeLessThanOrEqual(1.5)
      }
    }
  })
})

describe('candleBody', () => {
  // TradingView's curve: the whole slot zoomed out, 3px from 2.5 to 4, then
  // easing from all of the slot to four fifths of it.
  it('fills the whole slot zoomed out, so a narrow chart keeps its colour', () => {
    expect(candleBody(1, 1)).toBe(1)
    expect(candleBody(2, 1)).toBe(2)
    expect(candleBody(2, 2)).toBe(4)
    expect(candleBody(2.4, 1)).toBe(2)
  })

  it('is 3px from 2.5 to 4, and four fifths of a wide slot', () => {
    expect(candleBody(2.5, 1)).toBe(2)
    expect(candleBody(3, 1)).toBe(3)
    expect(candleBody(4, 1)).toBe(3)
    expect(candleBody(4, 2)).toBe(6)
    expect(candleBody(200, 1) / 200).toBeGreaterThan(0.79)
    expect(candleBody(200, 1) / 200).toBeLessThan(0.81)
  })

  it('never leaves its slot, and never drops below a device pixel', () => {
    for (const dpr of DPRS) {
      for (const bw of [0.3, ...SLOTS]) {
        const w = candleBody(bw, dpr)
        expect(w).toBeGreaterThanOrEqual(Math.floor(dpr))
        if (bw * dpr >= Math.floor(dpr)) expect(w).toBeLessThanOrEqual(Math.max(Math.floor(dpr), Math.floor(bw * dpr)))
      }
    }
  })
})

describe('candleStyle', () => {
  it('outlines a candle from 4px and draws a narrower one solid', () => {
    expect([10, 4, 3.99, 2, 1, 0.5].map(candleStyle)).toEqual([
      'bordered', 'bordered', 'solid', 'solid', 'solid', 'solid',
    ])
  })
})

describe('a narrow candle', () => {
  // A canvas that remembers the colour of every rectangle filled.
  const canvas = () => {
    const fills = []
    const g = { fillStyle: '', save() {}, restore() {}, setTransform() {} }
    g.fillRect = (x, y, w, h) => fills.push({ colour: g.fillStyle, w, h })
    return { g, fills }
  }
  const S = (bw) => ({
    bars: { n: 1, open: [100], close: [110], high: [115], low: [95], time: [0] },
    plot: { x: 0, y: 0, w: 400, h: 200 }, bw, dpr: 1, firstVisible: 0, lastVisible: 0,
    toX: () => 50, toY: (p) => 200 - p,
  })

  // The bug: zoomed out, the wick was drawn in the darker border shade and
  // the body was a quarter narrower than its slot, so the chart read as grey
  // lines beside TradingView's in the same colours.
  for (const bw of [1, 2.5, 4]) {
    it(`draws wick and body in the fill colour at a ${bw}px slot`, () => {
      const { g, fills } = canvas()
      paintCandles(g, S(bw))
      expect(fills.map((f) => f.colour)).toEqual([T.up, T.up])
      expect(fills[1].h).toBe(10)
    })
  }

  it('keeps the darker wick and outline once a candle is wide enough to carry them', () => {
    const { g, fills } = canvas()
    paintCandles(g, S(10))
    expect(fills.map((f) => f.colour)).toEqual([T.upBorder, T.upBorder, T.up])
  })
})

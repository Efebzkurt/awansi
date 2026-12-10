import { describe, expect, it } from 'vitest'
import { paintOpenPosition } from '../src/features/chart/engine/paint/position.js'

// A canvas that remembers every line it strokes, every rectangle it outlines
// and every piece of text it writes, and answers anything else the painter
// asks of it with nothing.
function canvas() {
  const lines = []
  const rects = []
  const texts = []
  let path = []
  const g = new Proxy({
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    stroke() { lines.push(path) },
    strokeRect(x, y, w, h) { rects.push([x, y, w, h]) },
    fillText(t, x, y) { texts.push({ t, x, y }) },
    measureText(s) { return { width: String(s).length * 6 } },
  }, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: () => true,
  })
  return { g, lines, rects, texts }
}

const plot = { x: 0, y: 0, w: 700, h: 400 }
const scene = (extra, position) => ({
  plot,
  toY: (p) => 400 - p,
  priceW: 60,
  dp: 2,
  quoteAsset: 'USDC',
  position: {
    side: 'long', entry: 200, tp: 300, sl: 100, qty: 1, pending: false,
    tpSet: true, slSet: true, upnl: 12.5,
    ...position,
  },
  positionQty: 1,
  pickedLevel: 'entry',
  hits: {},
  ...extra,
})

// What is written in the box on the entry line, left to right: at the entry's
// height and inside the plot, which leaves out the entry's tag on the axis.
const entryBox = (texts) => texts
  .filter((x) => x.y === 200 && x.x < plot.x + plot.w)
  .sort((a, b) => a.x - b.x)
  .map((x) => x.t)

// Pressing the entry selects the whole position. That used to outline the span
// from target to stop in dots, whose two sides stood up the full height of the
// trade as vertical lines; a target or a stop picked the same way drew none.
describe('a selected position', () => {
  it('draws no outline around its levels', () => {
    const { g, lines, rects } = canvas()
    paintOpenPosition(g, scene({ selected: true }))
    expect(rects).toEqual([])
    const vertical = lines.filter((p) => p.length > 1 && p.every(([x]) => x === p[0][0]))
    expect(vertical).toEqual([])
  })
})

describe('the box on the entry line', () => {
  it('ends with the open position\'s pnl, shut or open', () => {
    for (const pickedLevel of [null, 'entry']) {
      const { g, texts } = canvas()
      paintOpenPosition(g, scene({ pickedLevel }))
      expect(entryBox(texts).at(-1)).toBe('P&L: +12.50')
    }
  })

  it('signs a loss', () => {
    const { g, texts } = canvas()
    paintOpenPosition(g, scene({ pickedLevel: null }, { upnl: -7.25 }))
    expect(entryBox(texts).at(-1)).toBe('P&L: -7.25')
  })

  it('says nothing about pnl on an order that has not filled', () => {
    const { g, texts } = canvas()
    paintOpenPosition(g, scene({ pickedLevel: null }, { pending: true }))
    expect(entryBox(texts).some((t) => t.startsWith('P&L'))).toBe(false)
  })
})

// A staged plan's box is the plan and nothing else. Its keys were tried in
// here, and a sentence in dark ink on the white block read worse than the
// strip above it, see EntryStrip.
describe('the box on a staged plan', () => {
  it('names no keys', () => {
    const staged = { pending: true, staged: true, tpSet: false, slSet: false }
    for (const pickedLevel of [null, 'entry']) {
      const { g, texts } = canvas()
      paintOpenPosition(g, scene({ pickedLevel }, staged))
      const box = entryBox(texts)
      expect(box).not.toContain('Esc')
      expect(box).not.toContain('send')
    }
  })
})

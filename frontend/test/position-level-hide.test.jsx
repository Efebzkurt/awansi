/**
 * A position's level pressed off on its pill in the strip: ENT, TP or SL.
 *
 * The press hides that level on the chart it was made on and nowhere else, and
 * a second press brings it back. Hidden means gone from the drawing and from
 * the hand alike: no line, no box, no price on the axis, and nothing for a
 * press to take hold of where the line was.
 */
import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { paintOpenPosition } from '../src/features/chart/engine/paint/position.js'
import { useHitTests } from '../src/features/chart/engine/useHitTests.js'
import { POSITION_PILLS, levelShown, toggled } from '../src/features/chart/engine/scalePills.js'

function canvas() {
  const lines = []
  const texts = []
  let path = []
  const g = new Proxy({
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    stroke() { lines.push(path) },
    fillText(t, x, y) { texts.push({ t, x, y }) },
    measureText(s) { return { width: String(s).length * 6 } },
  }, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: () => true,
  })
  return { g, lines, texts }
}

const plot = { x: 0, y: 0, w: 700, h: 400 }
const toY = (p) => 400 - p
// Entry at 200, target at 300, stop at 100: drawn at y 200, 100 and 300.
const position = {
  side: 'long', entry: 200, tp: 300, sl: 100, qty: 1, pending: true, kind: 'limit',
  tpSet: true, slSet: true,
}
const scene = (hiddenLevels) => ({
  plot, toY, priceW: 60, dp: 2, quoteAsset: 'USDC', position, positionQty: 1,
  pickedLevel: null, hits: {}, hiddenLevels,
})

// Whether anything was drawn at a height: a line across it or words on it.
const drawnAt = ({ lines, texts }, y) => (
  lines.some((p) => p.length > 1 && p.every(([, py]) => Math.abs(py - y) < 1))
  || texts.some((t) => Math.abs(t.y - y) < 1)
)

describe('the painter', () => {
  it('draws all three levels when none is pressed off', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(new Set()))
    for (const y of [100, 200, 300]) expect(drawnAt(c, y)).toBe(true)
  })

  it('leaves out the stop and nothing else', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(new Set(['pos.sl'])))
    expect(drawnAt(c, 300)).toBe(false)
    expect(drawnAt(c, 100)).toBe(true)
    expect(drawnAt(c, 200)).toBe(true)
  })

  it('leaves out the entry and the target together', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(new Set(['pos.entry', 'pos.tp'])))
    expect(drawnAt(c, 200)).toBe(false)
    expect(drawnAt(c, 100)).toBe(false)
    expect(drawnAt(c, 300)).toBe(true)
  })
})

describe('the hand', () => {
  const hits = (hiddenLevels) => renderHook(() => useHitTests({
    bars: { n: 0 }, plot, subRects: [], position, resting: [], ind: { mas: [] },
    toY, toIndex: () => 0, legendRef: { current: null }, hiddenLevels,
  })).result.current

  it('takes hold of a level that is drawn', () => {
    const h = hits(new Set())
    expect(h.zone(300, 100)).toBe('tp')
    expect(h.zone(300, 300)).toBe('sl')
    expect(h.zone(300, 200)).toBe('entry')
    expect(h.overPosition(300, 100)).toBe(true)
  })

  it('finds nothing where a pressed-off level would be', () => {
    const h = hits(new Set(['pos.tp', 'pos.entry']))
    expect(h.zone(300, 100)).toBe('plot')
    expect(h.zone(300, 200)).toBe('plot')
    expect(h.overPosition(300, 100)).toBe(false)
    expect(h.overPosition(300, 200)).toBe(false)
    expect(h.zone(300, 300)).toBe('sl')
    // The band a right click aims at is the levels still drawn.
    expect(h.inOrderSpan(300, 150)).toBe(false)
    expect(h.inOrderSpan(300, 300)).toBe(true)
  })
})

describe('the pills', () => {
  it('name the three levels of the position', () => {
    expect(POSITION_PILLS).toEqual({ 'pos.entry': 'entry', 'pos.tp': 'tp', 'pos.sl': 'sl' })
  })

  it('switch a level off and on again', () => {
    const off = toggled(new Set(), 'pos.sl')
    expect(levelShown(off, 'sl')).toBe(false)
    expect(levelShown(off, 'tp')).toBe(true)
    expect(levelShown(toggled(off, 'pos.sl'), 'sl')).toBe(true)
  })
})

// The strip beyond the price axis is where the ENT, TP and SL pills are drawn.
// It was taken only for indicators and session levels, so a range chart with
// none on drew a position's pills past the edge of the canvas.
describe('the strip beyond the price axis', () => {
  it('is taken for a position when nothing else is on', async () => {
    const { wantsStrip } = await import('../src/features/chart/engine/scalePills.js')
    const bare = { sessionRows: [], showVwap: false, indicators: {}, resting: [] }
    expect(wantsStrip({ ...bare, position: null })).toBe(false)
    expect(wantsStrip({ ...bare, position })).toBe(true)
    expect(wantsStrip({ ...bare, resting: [{ side: 'sell', trigger_price: 43617 }] })).toBe(true)
    expect(wantsStrip({ ...bare, indicators: { bb: { on: true } } })).toBe(true)
  })
})

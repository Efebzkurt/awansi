import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { fromHistory } from '../src/features/market/series.ts'
import { PAD, TIME_H, HOLD_MS, pressWasClick } from '../src/features/chart/engine/layout.js'

/**
 * A tap on a fib and then a press that takes hold of its border.
 *
 * The browser calls any two presses close together a double click, whatever
 * the second one did. So a quick tap to select a fib followed by a press and
 * drag on its top line resized it and then opened its settings on top, when
 * the hand was only reaching for the border. A double click opens the
 * settings only when its second press was a click: it did not move and was
 * not held.
 */

describe('pressWasClick', () => {
  it('is a click when the press neither moved nor was held', () => {
    expect(pressWasClick({ moved: false, held: 90 })).toBe(true)
    expect(pressWasClick(null)).toBe(true)
  })

  it('is not when it moved, or was held', () => {
    expect(pressWasClick({ moved: true, held: 90 })).toBe(false)
    expect(pressWasClick({ moved: false, held: HOLD_MS })).toBe(false)
  })
})

const STEP = 60_000

function series(n = 200) {
  const bars = []
  let p = 100
  for (let i = 0; i < n; i++) {
    const o = p
    p = o + Math.sin(i / 7) * 0.8
    bars.push({ t: 1_700_000_000_000 + i * STEP, o, h: Math.max(o, p) + 0.5, l: Math.min(o, p) - 0.5, c: p, v: 10, q: 10 * p, n: 5, partial: i === n - 1 })
  }
  return fromHistory(bars, STEP, 'TESTUSDT')
}

function stubContext(canvas) {
  const fn = () => {}
  return new Proxy({}, {
    get(t, k) {
      if (k === 'canvas') return canvas
      if (k in t) return t[k]
      if (k === 'measureText') return (s) => ({ width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => ({ addColorStop: fn })
      if (k === 'getLineDash') return () => []
      return fn
    },
    set(t, k, v) { t[k] = v; return true },
  })
}

const W = 900
const H = 520
const restore = []

beforeAll(() => {
  const patch = (obj, key, desc) => {
    restore.push([obj, key, Object.getOwnPropertyDescriptor(obj, key)])
    Object.defineProperty(obj, key, { configurable: true, ...desc })
  }
  const contexts = new WeakMap()
  patch(HTMLCanvasElement.prototype, 'getContext', {
    value(kind) {
      if (kind !== '2d') return null
      if (!contexts.has(this)) contexts.set(this, stubContext(this))
      return contexts.get(this)
    },
  })
  patch(HTMLElement.prototype, 'clientWidth', { get: () => W })
  patch(HTMLElement.prototype, 'clientHeight', { get: () => H })
  patch(HTMLCanvasElement.prototype, 'getBoundingClientRect', {
    value: () => ({ left: 0, top: 0, x: 0, y: 0, right: W, bottom: H, width: W, height: H, toJSON() {} }),
  })
})

afterAll(() => {
  for (const [obj, key, desc] of restore.reverse()) {
    if (desc) Object.defineProperty(obj, key, desc)
    else delete obj[key]
  }
})

// A clock the test moves, so a held press is held without waiting for it. Set
// up per test, because the config restores every mock after each one.
let now = 1_000_000
beforeEach(() => { vi.spyOn(Date, 'now').mockImplementation(() => now) })
afterEach(cleanup)

// The price scale pinned at 0 to 200, so a price is a known height: the fib
// from 50 to 150 has its 1 line, the top one, a quarter of the way down.
const PLOT_H = H - PAD.top - TIME_H
const TOP = PAD.top + PLOT_H / 4
const X = 600

function mount() {
  const bars = series()
  const fib = {
    id: 'f', tool: 'fib',
    a: { t: bars.t0 + (bars.n - 100) * STEP, p: 50 },
    b: { t: bars.t0 + (bars.n - 60) * STEP, p: 150 },
  }
  const onUpdateDrawing = vi.fn()
  // The drawings kept in state, as the terminal keeps them, so the line is
  // where the drag left it when the double click looks for it.
  function Harness() {
    const [drawings, setDrawings] = useState([fib])
    return (
      <Chart
        bars={bars}
        view={{ start: bars.n - 120, count: 120 }}
        setView={() => {}}
        priceView={{ lo: 0, hi: 200 }}
        setPriceView={() => {}}
        drawings={drawings}
        onAddDrawing={() => {}}
        onUpdateDrawing={(d) => {
          onUpdateDrawing(d)
          setDrawings((all) => all.map((x) => (x.id === d.id ? d : x)))
        }}
        onRemoveDrawing={() => {}}
      />
    )
  }
  const utils = render(<Harness />)
  return { canvas: utils.container.querySelector('canvas'), onUpdateDrawing }
}

const settings = () => screen.queryByText('Fib Retracement')

// One press and release at a point, `held` milliseconds apart, moving to `toY`
// in between when it is given.
function press(canvas, y, { held = 80, toY } = {}) {
  fireEvent.mouseDown(canvas, { button: 0, clientX: X, clientY: y })
  now += held
  if (toY !== undefined) {
    fireEvent.mouseMove(canvas, { buttons: 1, clientX: X, clientY: y + (toY - y) / 2 })
    fireEvent.mouseMove(canvas, { buttons: 1, clientX: X, clientY: toY })
  }
  fireEvent.mouseUp(canvas, { button: 0, clientX: X, clientY: toY ?? y })
  fireEvent.click(canvas, { button: 0, clientX: X, clientY: toY ?? y })
  now += 60
}

describe('a double click on a fib', () => {
  it('opens its settings when both presses are clicks', async () => {
    const { canvas } = mount()
    await act(async () => { press(canvas, TOP) })
    await act(async () => { press(canvas, TOP) })
    await act(async () => { fireEvent.doubleClick(canvas, { clientX: X, clientY: TOP }) })
    expect(settings()).not.toBeNull()
  })

  it('resizes and opens nothing when the second press drags the top line', async () => {
    const { canvas, onUpdateDrawing } = mount()
    await act(async () => { press(canvas, TOP) })
    await act(async () => { press(canvas, TOP, { toY: TOP - 40 }) })
    await act(async () => { fireEvent.doubleClick(canvas, { clientX: X, clientY: TOP - 40 }) })
    expect(onUpdateDrawing).toHaveBeenCalled()
    // Resized by its top line: the 1 line moved up, the 0 line stayed.
    expect(onUpdateDrawing.mock.lastCall[0].b.p).toBeGreaterThan(150)
    expect(onUpdateDrawing.mock.lastCall[0].a.p).toBe(50)
    expect(settings()).toBeNull()
  })

  it('opens nothing when the second press is held', async () => {
    const { canvas } = mount()
    await act(async () => { press(canvas, TOP) })
    await act(async () => { press(canvas, TOP, { held: HOLD_MS + 100 }) })
    await act(async () => { fireEvent.doubleClick(canvas, { clientX: X, clientY: TOP }) })
    expect(settings()).toBeNull()
  })
})

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { fromHistory } from '../src/features/market/series.ts'

/**
 * What the chart repaints for.
 *
 * The canvas is drawn by one effect, and React runs it again only when
 * something in its list changes. Three things the paint draws were missing
 * from the list: the resting orders, the order lit from the blotter, and the
 * countdown to the bar's close. A change to one of them alone was not drawn
 * until something else moved the chart, so on a quiet market an order line
 * stayed where it had been, or did not appear, until the next trade. The
 * resting orders reached it only through values built from them; the other
 * two not at all.
 *
 * The harness is chart-fast-clicks.test.jsx's: a 2d context that takes any
 * call, and a wrapper with a real size.
 */

const STEP = 60_000

function series(n = 200) {
  const bars = []
  // Ending now, so the forming bar has time left to count down.
  const t0 = Math.floor(Date.now() / STEP) * STEP - (n - 1) * STEP
  let p = 100
  for (let i = 0; i < n; i++) {
    const o = p
    p = o + Math.sin(i / 7) * 0.8
    const h = Math.max(o, p) + 0.5
    const l = Math.min(o, p) - 0.5
    bars.push({ t: t0 + i * STEP, o, h, l, c: p, v: 10, q: 10 * p, n: 5, partial: i === n - 1 })
  }
  return fromHistory(bars, STEP, 'TESTUSDT')
}

// A 2d context that accepts anything. Methods are no-ops, measureText returns a
// width in proportion to the text, and gradients take stops.
function stubContext(canvas) {
  const store = {}
  const fn = () => {}
  return new Proxy(store, {
    get(t, k) {
      if (k === 'canvas') return canvas
      if (k in t) return t[k]
      if (k === 'measureText') {
        return (s) => ({
          width: String(s).length * 6,
          actualBoundingBoxAscent: 8,
          actualBoundingBoxDescent: 2,
          fontBoundingBoxAscent: 9,
          fontBoundingBoxDescent: 3,
        })
      }
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') {
        return () => ({ addColorStop: fn })
      }
      if (k === 'getLineDash') return () => []
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) })
      if (k === 'isPointInPath' || k === 'isPointInStroke') return () => false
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
  // The canvas only. Given to every element, the legend would cover the whole
  // plot and every press would land on it.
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

afterEach(cleanup)


function mount() {
  const bars = series()
  const view = { start: bars.n - 120, count: 120 }
  const onPaint = vi.fn()
  const noop = () => {}
  const props = {
    bars, view, setView: noop, setPriceView: noop, tool: null, drawings: [],
    onAddDrawing: noop, onUpdateDrawing: noop, onRemoveDrawing: noop, onToolDone: noop,
    onPaint,
  }
  const utils = render(<Chart {...props} resting={[]} />)
  return { props, onPaint, rerender: (extra) => utils.rerender(<Chart {...props} resting={[]} {...extra} />) }
}

const order = { id: 'o1', side: 'buy', type: 'limit', price: 99, qty: 1 }

describe('the chart repaints', () => {
  it('for a resting order and nothing else', async () => {
    const { onPaint, rerender } = mount()
    await act(async () => {})
    const before = onPaint.mock.calls.length
    await act(async () => { rerender({ resting: [order] }) })
    expect(onPaint.mock.calls.length).toBeGreaterThan(before)
    expect(onPaint.mock.calls.at(-1)[1].resting).toEqual([order])
  })

  it('for the order lit from the blotter and nothing else', async () => {
    const { onPaint, rerender } = mount()
    const resting = [order]
    await act(async () => { rerender({ resting }) })
    const before = onPaint.mock.calls.length
    await act(async () => { rerender({ resting, highlightID: 'o1' }) })
    expect(onPaint.mock.calls.length).toBeGreaterThan(before)
    expect(onPaint.mock.calls.at(-1)[1].highlightID).toBe('o1')
  })

  // While the pointer rests on the live price's tag it shows how long the bar
  // has left. The text was worked out again every second and not drawn: the
  // clock stood still until the next trade moved the chart.
  it('for the countdown to the bar closing, every second', async () => {
    const { props, onPaint, rerender } = mount()
    const live = { snap: { price: props.bars.close[props.bars.n - 1] } }
    await act(async () => { rerender({ live }) })
    const S = onPaint.mock.calls.at(-1)[1]
    const canvas = document.querySelector('canvas')
    const x = S.plot.x + S.plot.w + 20
    const y = S.toY(live.snap.price)
    await act(async () => {
      canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    const first = onPaint.mock.calls.at(-1)[1].closeIn
    expect(first).toBeTruthy()
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)) })
    expect(onPaint.mock.calls.at(-1)[1].closeIn).not.toBe(first)
  })
})

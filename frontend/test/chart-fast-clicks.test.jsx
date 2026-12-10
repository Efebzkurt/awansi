import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { TOOLS } from '../src/features/chart/lib/drawings.js'
import { fromHistory } from '../src/features/market/series.ts'

/**
 * Two fast clicks with a drawing tool, on the real chart.
 *
 * This has crashed the terminal twice, both times with React's "Maximum update
 * depth exceeded", and both times from the same shape of mistake: a setState
 * that runs after every commit and hands React a value equal to the one it
 * holds. React only drops such an update before rendering when the component
 * has nothing else queued, and the first click of a two point tool leaves the
 * half drawn shape's update queued, so every commit forced another render and
 * the effect ran again until React gave up. First it was the canvas size (see
 * useCanvasSize), then the level crosses measured in the paint.
 *
 * Nothing about it is visible to a test of the pure parts, so this mounts the
 * whole chart. The canvas is a stub that answers every call, since jsdom has no
 * 2d context, and the wrapper reports a real size, since jsdom lays nothing out.
 */

const STEP = 60_000

function series(n = 200) {
  const bars = []
  let p = 100
  for (let i = 0; i < n; i++) {
    const o = p
    p = o + Math.sin(i / 7) * 0.8
    const h = Math.max(o, p) + 0.5
    const l = Math.min(o, p) - 0.5
    bars.push({ t: 1_700_000_000_000 + i * STEP, o, h, l, c: p, v: 10, q: 10 * p, n: 5, partial: i === n - 1 })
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

function mount(tool) {
  const bars = series()
  const onAddDrawing = vi.fn()
  const onToolDone = vi.fn()
  // The boundary is what the terminal has; here it turns a render loop into a
  // test failure with React's own message rather than an unhandled throw.
  const errors = []
  const spy = vi.spyOn(console, 'error').mockImplementation((...a) => { errors.push(a.join(' ')) })
  const utils = render(
    <Chart
      bars={bars}
      view={{ start: bars.n - 120, count: 120 }}
      setView={() => {}}
      setPriceView={() => {}}
      tool={tool}
      drawings={[]}
      onAddDrawing={onAddDrawing}
      onUpdateDrawing={() => {}}
      onRemoveDrawing={() => {}}
      onToolDone={onToolDone}
    />,
  )
  const canvas = utils.container.querySelector('canvas')
  return { canvas, onAddDrawing, errors, restoreConsole: () => spy.mockRestore() }
}

// Dispatched straight to the element, outside act(), so React schedules these
// the way it does for a hand on a mouse: the mousemove's update can still be
// queued when the next press commits, which is the state the loop needs.
function send(el, type, x, y) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX: x, clientY: y }))
}

const tick = () => new Promise((r) => setTimeout(r, 0))

// A tick after each release, so React has committed the first click before the
// second one reads it, as it would have between two real presses. Moves and the
// press after them go in back to back with nothing between: a hand moving fast
// presses in the same frame it moved in, and that is what leaves the move's
// update queued when the press commits. Given a tick, React flushes the move
// first and the loop never starts, so this test would pass on the broken code.
async function gesture(el, steps) {
  for (const [type, x, y] of steps) {
    send(el, type, x, y)
    if (type === 'mouseup' || type === 'click') await tick()
  }
}

const TWO_POINT = TOOLS.filter((t) => t.points === 2).map((t) => t.id)

describe('two fast clicks with a drawing tool', () => {
  it('covers every two point tool on the rail', () => {
    expect(TWO_POINT).toEqual(expect.arrayContaining(['trend', 'ray', 'fib', 'rect', 'measure']))
  })

  for (const tool of TWO_POINT) {
    it(`places a ${tool} without a render loop`, async () => {
      const { canvas, onAddDrawing, errors, restoreConsole } = mount(tool)
      try {
        const prev = globalThis.IS_REACT_ACT_ENVIRONMENT
        globalThis.IS_REACT_ACT_ENVIRONMENT = false
        let thrown = null
        try {
          await gesture(canvas, [
            ['mousemove', 300, 200],
            ['mousedown', 300, 200],
            ['mouseup', 300, 200],
            ['click', 300, 200],
            ...Array.from({ length: 10 }, (_, i) => ['mousemove', 320 + i * 18, 192 - i * 7]),
            ['mousedown', 500, 120],
            ['mouseup', 500, 120],
            ['click', 500, 120],
          ])
          // Let whatever the presses queued run to the end.
          await new Promise((r) => setTimeout(r, 50))
        } catch (e) {
          thrown = e
        } finally {
          globalThis.IS_REACT_ACT_ENVIRONMENT = prev
        }
        await act(async () => {})
        const loop = errors.find((m) => /Maximum update depth/.test(m))
        expect(thrown?.message ?? null).toBeNull()
        expect(loop ?? null).toBeNull()
        expect(canvas.isConnected).toBe(true)
        expect(onAddDrawing).toHaveBeenCalledTimes(1)
      } finally {
        restoreConsole()
      }
    })
  }
})

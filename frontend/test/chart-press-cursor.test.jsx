import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { fromHistory } from '../src/features/market/series.ts'
import { DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'

/**
 * What the cursor says while the button is down.
 *
 * Pressing a drawing and pressing the chart behind it both showed the closed
 * hand, so there was no telling, until the mouse moved, whether the press had
 * taken hold of the line or was about to pan the chart. Mounted whole, with a
 * stub canvas and a real size, the way chart-fast-clicks.test.jsx does it.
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

function stubContext(canvas) {
  const fn = () => {}
  return new Proxy({}, {
    get(t, k) {
      if (k === 'canvas') return canvas
      if (k in t) return t[k]
      if (k === 'measureText') {
        return (s) => ({ width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
      }
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') {
        return () => ({ addColorStop: fn })
      }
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

afterEach(cleanup)

const send = (el, type, x, y) => act(() => {
  el.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX: x, clientY: y,
  }))
})

describe('the cursor while the button is down', () => {
  it('is not the same on a drawing as on the chart behind it', async () => {
    const bars = series()
    const line = { id: 'h', tool: 'hline', a: { t: bars.t0 + 150 * STEP, p: 100 }, b: { t: 0, p: 100 } }
    const { container } = render(
      <Chart
        bars={bars}
        view={{ start: bars.n - 120, count: 120 }}
        setView={() => {}}
        setPriceView={() => {}}
        tool="cursor"
        drawings={[line]}
        onAddDrawing={() => {}}
        onUpdateDrawing={() => {}}
        onRemoveDrawing={() => {}}
        onToolDone={() => {}}
      />,
    )
    const canvas = container.querySelector('canvas')

    // Where the line is, found the way a hand finds it: by the cursor changing
    // under it.
    let y = -1
    for (let at = 20; at < H - 60 && y < 0; at += 2) {
      await send(canvas, 'mousemove', 300, at)
      if (canvas.style.cursor === 'move') y = at
    }
    expect(y).toBeGreaterThan(0)

    await send(canvas, 'mousedown', 300, y)
    await send(canvas, 'mousemove', 310, y + 4)
    const onDrawing = canvas.style.cursor
    await send(canvas, 'mouseup', 310, y + 4)

    const clear = y > H / 2 ? 40 : H - 80
    await send(canvas, 'mousemove', 300, clear)
    await send(canvas, 'mousedown', 300, clear)
    await send(canvas, 'mousemove', 340, clear)
    const onChart = canvas.style.cursor
    await send(canvas, 'mouseup', 340, clear)

    expect(onChart).toBe('grabbing')
    expect(onDrawing).toBe('move')
  })

  // Not a press, but the same question asked a moment earlier: a click on an
  // indicator's line selects it, and nothing said so until it had.
  it('is a hand over an indicator line, and a crosshair beside it', async () => {
    const bars = series()
    const { container } = render(
      <Chart
        bars={bars}
        view={{ start: bars.n - 120, count: 120 }}
        setView={() => {}}
        setPriceView={() => {}}
        tool="cursor"
        drawings={[]}
        indicators={DEFAULT_INDICATORS}
        onAddDrawing={() => {}}
        onUpdateDrawing={() => {}}
        onRemoveDrawing={() => {}}
        onToolDone={() => {}}
      />,
    )
    const canvas = container.querySelector('canvas')
    const seen = new Set()
    for (let at = 20; at < H - 60; at += 2) {
      await send(canvas, 'mousemove', 300, at)
      seen.add(canvas.style.cursor)
    }
    expect(seen).toContain('pointer')
    expect(seen).toContain('crosshair')
  })

  // A click anywhere in an indicator's own pane selects it, so the whole pane
  // says so, not just its line.
  it('is a hand everywhere in an indicator\'s own pane', async () => {
    const bars = series()
    const { container } = render(
      <Chart
        bars={bars}
        view={{ start: bars.n - 120, count: 120 }}
        setView={() => {}}
        setPriceView={() => {}}
        tool="cursor"
        drawings={[]}
        indicators={{ ...DEFAULT_INDICATORS, rsi: { ...DEFAULT_INDICATORS.rsi, on: true } }}
        onAddDrawing={() => {}}
        onUpdateDrawing={() => {}}
        onRemoveDrawing={() => {}}
        onToolDone={() => {}}
      />,
    )
    const canvas = container.querySelector('canvas')
    // The pane sits at the bottom of the chart, above the time axis. Its whole
    // height answers the same, whatever the line is doing.
    const bottom = []
    for (let at = H - 90; at < H - 40; at += 5) {
      await send(canvas, 'mousemove', 300, at)
      bottom.push(canvas.style.cursor)
    }
    expect(bottom.filter((c) => c === 'pointer').length).toBeGreaterThan(5)
  })
})

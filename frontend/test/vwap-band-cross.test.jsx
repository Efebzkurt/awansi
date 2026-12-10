import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { fromHistory } from '../src/features/market/series.ts'

/**
 * The cross on a VWAP band takes the VWAP off, bands and all, in one press.
 *
 * It used to open a small menu asking whether the bands or the VWAP were meant.
 * That choice lives in the VWAP's gear in the indicator panel, where each band
 * has its own switch, so the cross does the one thing every other cross does.
 *
 * Mounts the whole chart, with the same canvas stub and wrapper size as
 * chart-fast-clicks.test.jsx, and finds a band by clicking down a column from
 * the top of the plot: the outermost upper band is the first VWAP line met.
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

function press(el, x, y) {
  const at = { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }
  fireEvent.mouseMove(el, { ...at, buttons: 0 })
  fireEvent.mouseDown(el, { ...at, buttons: 1 })
  fireEvent.mouseUp(el, { ...at, buttons: 0 })
  fireEvent.click(el, at)
}

describe('the cross on a VWAP band', () => {
  it('turns the VWAP off in one press, with no menu', async () => {
    const bars = series()
    const onIndicatorOff = vi.fn()
    const { container } = render(
      <Chart
        bars={bars}
        view={{ start: bars.n - 120, count: 120 }}
        setView={() => {}}
        setPriceView={() => {}}
        showVwap
        indicators={{ vwap: { on: true } }}
        onIndicatorOff={onIndicatorOff}
        // The prop the menu used to need. Passed so this would still find the
        // menu if it came back.
        onIndicatorPatch={() => {}}
        drawings={[]}
        onAddDrawing={() => {}}
        onUpdateDrawing={() => {}}
        onRemoveDrawing={() => {}}
      />,
    )
    const canvas = container.querySelector('canvas')
    // Right of the legend, well into the session so the bands are drawn.
    const x = 700
    let cross = null
    for (let y = 30; y < H - 60 && !cross; y += 2) {
      await act(async () => { press(canvas, x, y) })
      cross = container.querySelector('.leg-x')
    }
    expect(cross).not.toBeNull()

    // Its settings sit beside it, on the near side, and open the menu a
    // double-click opens.
    const gear = container.querySelector('.leg-gear')
    expect(gear).not.toBeNull()
    expect(parseFloat(gear.style.left)).toBeLessThan(parseFloat(cross.style.left))
    await act(async () => { fireEvent.click(gear) })
    expect(onIndicatorOff).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(cross) })

    expect(onIndicatorOff).toHaveBeenCalledTimes(1)
    expect(onIndicatorOff).toHaveBeenCalledWith('vwap')
    expect(container.querySelector('.ctx')).toBeNull()
  })
})

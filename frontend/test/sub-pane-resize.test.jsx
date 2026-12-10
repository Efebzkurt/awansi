import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'
import { fromHistory } from '../src/features/market/series.ts'
import {
  PAD, TIME_H, SUB_H, SUB_GAP, SUB_H_MIN, PLOT_H_MIN,
  subHeights, splitAt, dragSplit,
} from '../src/features/chart/engine/layout.js'

/**
 * The oscillator panes under the price chart, made taller or shorter by the
 * border above each one.
 *
 * The arithmetic first, then the gesture on the mounted chart: a border that
 * computes the right heights and that no press reaches is the half the pure
 * tests cannot see.
 */

describe('subHeights', () => {
  it('draws a pane nobody has dragged at SUB_H', () => {
    expect(subHeights(['rsi', 'macd'], {}, 1000)).toEqual([SUB_H, SUB_H])
  })

  it('draws a dragged pane at the height it was left at', () => {
    expect(subHeights(['rsi', 'macd'], { rsi: { paneH: 150 } }, 1000)).toEqual([150, SUB_H])
  })

  it('prefers the drag in progress over what is kept', () => {
    expect(subHeights(['rsi'], { rsi: { paneH: 150 } }, 1000, { rsi: 60 })).toEqual([60])
  })

  it('scales every pane down together when the window is too short for them', () => {
    const hs = subHeights(['rsi', 'macd'], { rsi: { paneH: 200 }, macd: { paneH: 200 } }, 200)
    expect(hs).toEqual([100, 100])
  })

  it('never draws a pane below its floor, whatever was stored', () => {
    expect(subHeights(['rsi'], { rsi: { paneH: 3 } }, 1000)).toEqual([SUB_H_MIN])
    expect(subHeights(['rsi'], { rsi: { paneH: 'tall' } }, 1000)).toEqual([SUB_H])
  })
})

describe('splitAt', () => {
  const plot = { x: 8, y: 12, w: 800, h: 300 }
  const subs = [
    { key: 'rsi', x: 8, y: 322, w: 800, h: 96 },
    { key: 'macd', x: 8, y: 428, w: 800, h: 96 },
  ]

  it('finds the border above each pane, in the gap', () => {
    expect(splitAt(300, 317, plot, subs)).toBe(0)
    expect(splitAt(300, 423, plot, subs)).toBe(1)
  })

  it('finds nothing inside a pane or beside the plot', () => {
    expect(splitAt(300, 370, plot, subs)).toBe(-1)
    expect(splitAt(820, 317, plot, subs)).toBe(-1)
  })
})

describe('dragSplit', () => {
  it('trades height with the price chart above the first pane', () => {
    expect(dragSplit(0, -50, [96], 400)).toEqual([146])
    expect(dragSplit(0, 30, [96], 400)).toEqual([66])
  })

  it('leaves the price chart its floor', () => {
    expect(dragSplit(0, -1000, [96], 400)).toEqual([96 + 400 - PLOT_H_MIN])
  })

  it('trades height between two panes and moves nothing else', () => {
    expect(dragSplit(1, 20, [96, 96], 300)).toEqual([116, 76])
    expect(dragSplit(1, -20, [96, 96], 300)).toEqual([76, 116])
  })

  it('stops either pane at its floor', () => {
    expect(dragSplit(1, 500, [96, 96], 300)).toEqual([192 - SUB_H_MIN, SUB_H_MIN])
    expect(dragSplit(1, -500, [96, 96], 300)).toEqual([SUB_H_MIN, 192 - SUB_H_MIN])
    expect(dragSplit(0, 500, [96], 300)).toEqual([SUB_H_MIN])
  })
})

// The chart itself, on a stub canvas, the same harness chart-fast-clicks uses.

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

afterEach(cleanup)

function mount(rsi = {}) {
  const bars = series()
  const onIndicatorPatch = vi.fn()
  const utils = render(
    <Chart
      bars={bars}
      view={{ start: bars.n - 120, count: 120 }}
      setView={() => {}}
      setPriceView={() => {}}
      indicators={{ ...DEFAULT_INDICATORS, rsi: { ...DEFAULT_INDICATORS.rsi, on: true, ...rsi } }}
      onIndicatorPatch={onIndicatorPatch}
      drawings={[]}
    />,
  )
  return { canvas: utils.container.querySelector('canvas'), onIndicatorPatch }
}

// With one pane of SUB_H, the border sits in the middle of the gap above it.
const BORDER = H - TIME_H - SUB_H - SUB_GAP / 2
const X = 300

describe('the border above a pane, on the chart', () => {
  it('sits where the layout says it does', () => {
    expect(BORDER).toBeGreaterThan(PAD.top + PLOT_H_MIN)
  })

  it('keeps the height a drag leaves the pane at', async () => {
    const { canvas, onIndicatorPatch } = mount()
    await act(async () => {
      fireEvent.mouseMove(canvas, { clientX: X, clientY: BORDER })
      fireEvent.mouseDown(canvas, { button: 0, clientX: X, clientY: BORDER })
      fireEvent.mouseMove(canvas, { clientX: X, clientY: BORDER - 20 })
      fireEvent.mouseMove(canvas, { clientX: X, clientY: BORDER - 60 })
      fireEvent.mouseUp(canvas, { button: 0, clientX: X, clientY: BORDER - 60 })
    })
    expect(onIndicatorPatch).toHaveBeenCalledTimes(1)
    expect(onIndicatorPatch).toHaveBeenCalledWith('rsi', { paneH: SUB_H + 60 })
  })

  it('shows the row resize cursor over it', async () => {
    const { canvas } = mount()
    await act(async () => { fireEvent.mouseMove(canvas, { clientX: X, clientY: BORDER }) })
    expect(canvas.style.cursor).toBe('row-resize')
  })

  it('changes nothing on a press that does not move', async () => {
    const { canvas, onIndicatorPatch } = mount()
    await act(async () => {
      fireEvent.mouseDown(canvas, { button: 0, clientX: X, clientY: BORDER })
      fireEvent.mouseUp(canvas, { button: 0, clientX: X, clientY: BORDER })
    })
    expect(onIndicatorPatch).not.toHaveBeenCalled()
  })

  it('puts a dragged pane back to SUB_H on a double click', async () => {
    // Stored 150 tall, so its border is 54 pixels higher than a fresh one's.
    const { canvas, onIndicatorPatch } = mount({ paneH: 150 })
    const at = BORDER - (150 - SUB_H)
    await act(async () => { fireEvent.doubleClick(canvas, { clientX: X, clientY: at }) })
    expect(onIndicatorPatch).toHaveBeenCalledWith('rsi', { paneH: undefined })
  })
})

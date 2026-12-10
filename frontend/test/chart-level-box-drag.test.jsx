import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import Chart from '../src/features/chart/Chart.jsx'
import { fromHistory } from '../src/features/market/series.ts'

/**
 * Taking hold of a level by its box.
 *
 * The box at the left end of a line is the part of it with any size, the part
 * the hand goes to. A press on it picked the level and stopped there, so a hand
 * that held the box and moved got the level's figures opened and the level left
 * where it was. Held and moved, the box carries the level the way the line does;
 * tapped, it still only picks it. Mounted whole, the way
 * chart-press-cursor.test.jsx does it.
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

// Every word the canvas was asked to write, and where.
let painted = []

function stubContext(canvas) {
  const fn = () => {}
  return new Proxy({}, {
    get(t, k) {
      if (k === 'canvas') return canvas
      if (k in t) return t[k]
      if (k === 'fillText') return (s, x, y) => { painted.push({ t: String(s), x, y }) }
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


// The box starts a few pixels into the plot, see paint/position.js.
const BOX_X = 22

function mount(over = {}) {
  const onCommitEntry = vi.fn()
  const onCommitLevel = vi.fn()
  const bars = series()
  const position = {
    side: 'long', kind: 'limit', entry: 100, tp: 102, sl: 98, qty: 1,
    pending: true, staged: true, tpSet: true, slSet: true, ...over,
  }
  const { container } = render(
    <Chart
      bars={bars}
      view={{ start: bars.n - 120, count: 120 }}
      setView={() => {}}
      setPriceView={() => {}}
      tool="cursor"
      drawings={[]}
      onAddDrawing={() => {}}
      onUpdateDrawing={() => {}}
      onRemoveDrawing={() => {}}
      onToolDone={() => {}}
      position={position}
      positionQty={1}
      onCommitEntry={onCommitEntry}
      onCommitLevel={onCommitLevel}
      onResize={() => {}}
    />,
  )
  return { canvas: container.querySelector('canvas'), container, onCommitEntry, onCommitLevel }
}

// The heights of the three lines, top to bottom, found the way a hand finds
// them: by the cursor turning into the resize arrows over each.
async function lines(canvas) {
  const bands = []
  let open = null
  for (let at = 14; at < H - 40; at += 3) {
    await send(canvas, 'mousemove', 400, at)
    const on = canvas.style.cursor === 'ns-resize'
    if (on && open == null) open = at
    if (!on && open != null) { bands.push(Math.round((open + at - 1) / 2)); open = null }
  }
  return bands
}

async function carry(canvas, x, y, dy) {
  await send(canvas, 'mousemove', x, y)
  await send(canvas, 'mousedown', x, y)
  for (let k = 1; k <= 5; k++) await send(canvas, 'mousemove', x, y + (dy * k) / 5)
  await send(canvas, 'mouseup', x, y + dy)
}

describe('a level held by its box', { timeout: 20_000 }, () => {
  it('carries the entry', async () => {
    const { canvas, onCommitEntry } = mount()
    const [, entryY] = await lines(canvas)
    expect(entryY).toBeGreaterThan(0)
    await carry(canvas, BOX_X, entryY, -30)
    expect(onCommitEntry).toHaveBeenCalledTimes(1)
    expect(onCommitEntry.mock.calls[0][0]).toBeGreaterThan(100)
  })

  it('carries a target', async () => {
    const { canvas, onCommitLevel } = mount()
    const [tpY] = await lines(canvas)
    await carry(canvas, BOX_X, tpY, -20)
    expect(onCommitLevel).toHaveBeenCalledTimes(1)
    expect(onCommitLevel.mock.calls[0][0]).toBe('tp')
    expect(onCommitLevel.mock.calls[0][1]).toBeGreaterThan(102)
  })

  it('moves the level by as much as the hand moved, wherever on the box it was taken', async () => {
    const { canvas, onCommitEntry } = mount()
    const [, entryY] = await lines(canvas)
    // Taken a few pixels below the line and carried nowhere vertically, past
    // the slop sideways: the entry stays where it was rather than jumping to
    // the height of the press.
    await send(canvas, 'mousemove', BOX_X, entryY + 5)
    await send(canvas, 'mousedown', BOX_X, entryY + 5)
    await send(canvas, 'mousemove', BOX_X + 10, entryY + 5)
    await send(canvas, 'mouseup', BOX_X + 10, entryY + 5)
    expect(onCommitEntry).toHaveBeenCalledTimes(1)
    expect(onCommitEntry.mock.calls[0][0]).toBeCloseTo(100, 1)
  })

  // A flick: the move and the release in one task, so nothing renders between
  // them. The release read the carried price from state, which was still the
  // render before the move, found none, and took the drag for a tap.
  it('carries the entry on a flick too quick to render between move and release', async () => {
    const { canvas, onCommitEntry } = mount()
    const [, entryY] = await lines(canvas)
    await send(canvas, 'mousedown', BOX_X, entryY)
    await act(() => {
      for (const [type, y] of [['mousemove', entryY - 30], ['mouseup', entryY - 30]]) {
        canvas.dispatchEvent(new MouseEvent(type, {
          bubbles: true, cancelable: true, button: 0,
          buttons: type === 'mouseup' ? 0 : 1, clientX: BOX_X, clientY: y,
        }))
      }
    })
    expect(onCommitEntry).toHaveBeenCalledTimes(1)
    expect(onCommitEntry.mock.calls[0][0]).toBeGreaterThan(100)
  })

  // Carried past its own stop, the entry goes where the hand goes and the price
  // on the axis says so. It used to stop at its last price until the hand came
  // back, refusing before it was let go of; the refusal is the release's, see
  // moveEntry. Here the release is still sent, at the hand's price.
  it('follows the hand past its stop and sends where it was let go of', async () => {
    // The stop a point under the entry, so the hand can pass it on screen.
    const { canvas, onCommitEntry } = mount({ sl: 99 })
    const [, entryY, slY] = await lines(canvas)
    expect(slY).toBeGreaterThan(entryY)
    const hand = slY + (slY - entryY) / 2
    await send(canvas, 'mousemove', 400, entryY)
    await send(canvas, 'mousedown', 400, entryY)
    await send(canvas, 'mousemove', 400, entryY + 10)
    painted = []
    await send(canvas, 'mousemove', 400, hand)
    // The axis tag at the hand's height, which the crosshair does not draw
    // while a line is carried, so it can only be the entry's.
    const tag = painted.filter((p) => p.x > W - 120 && Math.abs(p.y - hand) <= 3)
      .map((p) => Number(p.t.replace(/,/g, '')))
      .find((n) => Number.isFinite(n) && n > 0)
    expect(tag).toBeLessThan(99)
    await send(canvas, 'mouseup', 400, hand)
    expect(onCommitEntry).toHaveBeenCalledTimes(1)
    expect(onCommitEntry.mock.calls[0][0]).toBeLessThan(99)
  })

  it('sends nothing when tapped', async () => {
    const { canvas, container, onCommitEntry, onCommitLevel } = mount()
    const [tpY, entryY] = await lines(canvas)
    for (const y of [entryY, tpY]) {
      await send(canvas, 'mousedown', BOX_X, y)
      await send(canvas, 'mouseup', BOX_X, y)
    }
    expect(onCommitEntry).not.toHaveBeenCalled()
    expect(onCommitLevel).not.toHaveBeenCalled()
    // The target's box, tapped on an unfilled order, opens what it is worth to
    // be typed, which is what a press on it did before it could be carried.
    expect(container.querySelector('input')).not.toBeNull()
  })

  it('opens nothing to type while a target is carried by its box', async () => {
    const { canvas, container } = mount()
    const [tpY] = await lines(canvas)
    await carry(canvas, BOX_X, tpY, -20)
    expect(container.querySelector('input')).toBeNull()
  })
})

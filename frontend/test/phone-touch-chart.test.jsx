import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'

import { useTouchChart, LONG_PRESS_MS } from '../src/features/chart/engine/useTouchChart.js'

// A canvas stand-in that records every mouse and wheel event the hook says on
// a finger's behalf, in order, with where it was said.
function Pad({ enabled = true, log }) {
  const ref = useRef(null)
  useTouchChart(ref, enabled)
  const note = (e) => log.push({
    type: e.type, x: e.clientX, y: e.clientY, button: e.button, deltaY: e.deltaY,
  })
  return (
    <div
      ref={ref}
      data-testid="pad"
      onMouseDown={note}
      onMouseUp={note}
      onMouseMove={note}
      onClick={note}
      onDoubleClick={note}
      onContextMenu={note}
      onWheel={note}
    />
  )
}

const one = (x, y) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] })
const lift = (x, y) => ({ touches: [], changedTouches: [{ clientX: x, clientY: y }] })
const two = (a, b) => ({
  touches: [{ clientX: a[0], clientY: a[1] }, { clientX: b[0], clientY: b[1] }],
  changedTouches: [],
})
const types = (log, but = 'mousemove') => log.map((e) => e.type).filter((t) => t !== but)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); cleanup() })

describe('a finger on the chart, said as a mouse', () => {
  // The long press is the touch right click: it opens the menu with Limit Long
  // and Short at the price under the finger, or sends a staged plan, exactly
  // as the right button does on the desk. A press sent ahead of it would be a
  // left click as well, which on a staged plan is not nothing.
  it('makes a long press one right click, at the finger, and no press', () => {
    const log = []
    const { getByTestId } = render(<Pad log={log} />)
    const pad = getByTestId('pad')
    fireEvent.touchStart(pad, one(120, 80))
    vi.advanceTimersByTime(LONG_PRESS_MS + 10)
    fireEvent.touchEnd(pad, lift(120, 80))
    expect(types(log)).toEqual(['contextmenu'])
    const ctx = log.find((e) => e.type === 'contextmenu')
    expect([ctx.x, ctx.y, ctx.button]).toEqual([120, 80, 2])
  })

  it('makes a tap a click where it landed', () => {
    const log = []
    const { getByTestId } = render(<Pad log={log} />)
    const pad = getByTestId('pad')
    fireEvent.touchStart(pad, one(50, 60))
    vi.advanceTimersByTime(100)
    fireEvent.touchEnd(pad, lift(50, 60))
    expect(types(log)).toEqual(['mousedown', 'mouseup', 'click'])
  })

  // The press goes out from where the finger started, not from where it was
  // when it was clear it was a drag, or a level grabbed by its box would be
  // missed by the slop.
  it('makes a drag a press at the start, the moves, and a release', () => {
    const log = []
    const { getByTestId } = render(<Pad log={log} />)
    const pad = getByTestId('pad')
    fireEvent.touchStart(pad, one(100, 100))
    fireEvent.touchMove(pad, one(100, 130))
    fireEvent.touchMove(pad, one(100, 160))
    fireEvent.touchEnd(pad, lift(100, 160))
    expect(types(log)).toEqual(['mousedown', 'mouseup'])
    expect(log.find((e) => e.type === 'mousedown').y).toBe(100)
    expect(log.filter((e) => e.type === 'mousemove').map((e) => e.y)).toContain(160)
    // A drag that outlasts the long press is still a drag.
    vi.advanceTimersByTime(LONG_PRESS_MS * 2)
    expect(types(log)).not.toContain('contextmenu')
  })

  it('makes two quick taps a double click', () => {
    const log = []
    const { getByTestId } = render(<Pad log={log} />)
    const pad = getByTestId('pad')
    for (let i = 0; i < 2; i++) {
      fireEvent.touchStart(pad, one(70, 70))
      vi.advanceTimersByTime(40)
      fireEvent.touchEnd(pad, lift(70, 70))
      vi.advanceTimersByTime(60)
    }
    expect(types(log)).toContain('dblclick')
  })

  // Fingers apart is the wheel scrolled up, which is zooming in.
  it('makes a pinch the wheel, in by spreading and out by closing', () => {
    const log = []
    const { getByTestId } = render(<Pad log={log} />)
    const pad = getByTestId('pad')
    fireEvent.touchStart(pad, two([100, 100], [200, 100]))
    fireEvent.touchMove(pad, two([80, 100], [220, 100]))
    fireEvent.touchMove(pad, two([120, 100], [180, 100]))
    fireEvent.touchEnd(pad, { touches: [], changedTouches: [] })
    const wheels = log.filter((e) => e.type === 'wheel').map((e) => Math.sign(e.deltaY))
    expect(wheels).toEqual([-1, 1])
    expect(types(log)).not.toContain('mousedown')
  })

  // The desk keeps the browser's own handling of a touchscreen. Nothing here
  // listens unless the window is a phone.
  it('does nothing when not on a phone', () => {
    const log = []
    const { getByTestId } = render(<Pad log={log} enabled={false} />)
    const pad = getByTestId('pad')
    fireEvent.touchStart(pad, one(10, 10))
    vi.advanceTimersByTime(LONG_PRESS_MS + 10)
    fireEvent.touchEnd(pad, lift(10, 10))
    expect(log).toEqual([])
    expect(pad.style.touchAction).toBe('')
  })
})

/**
 * Ctrl+Z on the drawings, and Ctrl+C then Ctrl+V on a picked one.
 *
 * Before these, a line dragged by mistake stayed where it was dropped: there
 * was no history to go back through, and the only copy of a line was one drawn
 * again by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useDrawings } from '../src/features/chart/lib/useDrawings.js'
import { useChartKeys } from '../src/features/chart/engine/useChartKeys.js'
import { PASTE_PX, moveBy, pastedCopy } from '../src/features/chart/lib/drawings.js'

const line = (id, extra = {}) => ({
  id, tool: 'trend', a: { t: 1000, p: 100 }, b: { t: 2000, p: 110 }, ...extra,
})

const press = (key, mods = {}, target = window) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })
  act(() => { target.dispatchEvent(e) })
  return e
}

const on = (r, sym = 'BTC') => r.current.drawingsOn(sym)

beforeEach(() => localStorage.clear())
// Each hook adds its keys to the window, so one left mounted answers the next test's.
afterEach(cleanup)

describe('undo', () => {
  it('puts a dragged line back where it was picked up, in one step', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    const start = on(result)[0]

    // A drag is a change per mousemove, all carrying the drag they came from.
    const drag = { zone: 'drawing' }
    for (let i = 1; i <= 5; i++) {
      act(() => result.current.updateDrawing('BTC', moveBy(start, i * 10, i), drag))
    }
    expect(on(result)[0].a).toEqual({ t: 1050, p: 105 })

    press('z', { ctrlKey: true })
    expect(on(result)[0]).toEqual(start)

    // And the next one back is the line not being there at all.
    press('z', { ctrlKey: true })
    expect(on(result)).toHaveLength(0)
  })

  it('keeps two drags of the same line as two steps', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    const start = on(result)[0]
    act(() => result.current.updateDrawing('BTC', moveBy(start, 10, 0), { zone: 'drawing' }))
    const moved = on(result)[0]
    act(() => result.current.updateDrawing('BTC', moveBy(moved, 10, 0), { zone: 'drawing' }))

    press('z', { ctrlKey: true })
    expect(on(result)[0]).toEqual(moved)
  })

  it('goes forward again on Ctrl+Shift+Z and Ctrl+Y', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    act(() => result.current.addDrawing('BTC', line('b')))

    press('z', { ctrlKey: true })
    press('z', { ctrlKey: true })
    expect(on(result)).toHaveLength(0)
    press('Z', { ctrlKey: true, shiftKey: true })
    expect(on(result)).toHaveLength(1)
    press('y', { ctrlKey: true })
    expect(on(result)).toHaveLength(2)
  })

  it('forgets what was undone once something new is drawn', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    press('z', { ctrlKey: true })
    act(() => result.current.addDrawing('BTC', line('b')))
    press('y', { ctrlKey: true })
    expect(on(result).map((d) => d.id)).toEqual(['b'])
  })

  it('brings back a cleared chart', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    act(() => result.current.addDrawing('BTC', line('b')))
    act(() => result.current.clearDrawings('BTC'))
    press('z', { ctrlKey: true })
    expect(on(result)).toHaveLength(2)
  })

  it('takes each of several removals in one tick as its own step', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    act(() => result.current.addDrawing('BTC', line('b')))
    act(() => {
      result.current.removeDrawing('BTC', 'a')
      result.current.removeDrawing('BTC', 'b')
    })
    expect(on(result)).toHaveLength(0)
    press('z', { ctrlKey: true })
    expect(on(result).map((d) => d.id)).toEqual(['b'])
  })

  it('leaves the key to a field being typed in', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    const input = document.createElement('input')
    document.body.appendChild(input)
    const e = press('z', { ctrlKey: true }, input)
    expect(e.defaultPrevented).toBe(false)
    expect(on(result)).toHaveLength(1)
    input.remove()
  })

  it('does nothing while the drawings are hidden', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTC', line('a')))
    act(() => result.current.setShowDrawings(false))
    press('z', { ctrlKey: true })
    expect(on(result)).toHaveLength(1)
  })
})

// A chart 10 px a bar of 60 s, and 1 price a pixel, upside down like a screen.
const map = {
  x: (t) => t / 6,
  y: (p) => 1000 - p,
  t: (x) => x * 6,
  p: (y) => 1000 - y,
}

describe('pastedCopy', () => {
  it('lands a step down and to the right, as a drawing of its own', () => {
    const src = line('a', { slot: 2, offSlots: [1], kind: 'time', colour: '#ff0' })
    const copy = pastedCopy(src, map)
    expect(copy.id).not.toBe('a')
    expect(copy.a).toEqual({ t: 1000 + PASTE_PX * 6, p: 100 - PASTE_PX })
    expect(copy.b).toEqual({ t: 2000 + PASTE_PX * 6, p: 110 - PASTE_PX })
    expect(copy.colour).toBe('#ff0')
    expect(copy).not.toHaveProperty('slot')
    expect(copy).not.toHaveProperty('offSlots')
    expect(copy).not.toHaveProperty('kind')
  })
})

describe('copy and paste on a chart', () => {
  const keys = (over) => {
    const props = {
      drag: { current: null }, pickedId: 'a', setPickedId: vi.fn(), setPickedInd: vi.fn(),
      setCross: vi.fn(), setSelected: vi.fn(), setPickedLevel: vi.fn(),
      setLevelDrag: vi.fn(), setEntryDrag: vi.fn(), cancelDrawing: vi.fn(),
      onDiscardPosition: vi.fn(),
      active: true, map, drawings: [line('a')], showDrawings: true,
      onAddDrawing: vi.fn(), onCopyDrawing: vi.fn(), copiedDrawing: () => null,
      ...over,
    }
    renderHook(() => useChartKeys(props))
    return props
  }

  it('takes the picked drawing on Ctrl+C', () => {
    const p = keys()
    press('c', { ctrlKey: true })
    expect(p.onCopyDrawing).toHaveBeenCalledWith(line('a'))
  })

  it('leaves Ctrl+C to the page with nothing picked', () => {
    const p = keys({ pickedId: null })
    const e = press('c', { ctrlKey: true })
    expect(p.onCopyDrawing).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(false)
  })

  it('puts a copy down on Ctrl+V, picked, and copies from it next', () => {
    const p = keys({ copiedDrawing: () => line('a') })
    press('v', { ctrlKey: true })
    expect(p.onAddDrawing).toHaveBeenCalledTimes(1)
    const copy = p.onAddDrawing.mock.calls[0][0]
    expect(copy.a).toEqual({ t: 1000 + PASTE_PX * 6, p: 100 - PASTE_PX })
    expect(p.onCopyDrawing).toHaveBeenCalledWith(copy)
    expect(p.setPickedId).toHaveBeenCalledWith(copy.id)
  })

  it('answers only on the chart pressed last', () => {
    const p = keys({ active: false, copiedDrawing: () => line('a') })
    press('c', { ctrlKey: true })
    press('v', { ctrlKey: true })
    expect(p.onCopyDrawing).not.toHaveBeenCalled()
    expect(p.onAddDrawing).not.toHaveBeenCalled()
  })

  it('pastes nothing when nothing was copied on this market', () => {
    const p = keys()
    press('v', { ctrlKey: true })
    expect(p.onAddDrawing).not.toHaveBeenCalled()
  })
})

describe('the copy held between charts', () => {
  it('is offered only to the market it was taken on', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.copyDrawing('BTC', line('a')))
    expect(result.current.copiedFor('BTC')).toEqual(line('a'))
    expect(result.current.copiedFor('ETH')).toBeNull()
  })
})

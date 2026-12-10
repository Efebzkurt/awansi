/**
 * The arrow keys move the picked drawing.
 *
 * Before this the only way to move a line was the mouse, and the last pixel
 * of a level is the one a hand cannot place.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useDrawings } from '../src/features/chart/lib/useDrawings.js'
import { useChartKeys } from '../src/features/chart/engine/useChartKeys.js'
import { NUDGE_FAR_PX, NUDGE_PX, movedPx } from '../src/features/chart/lib/drawings.js'

const line = (id) => ({ id, tool: 'trend', a: { t: 1000, p: 100 }, b: { t: 2000, p: 110 } })

// A chart 10 px a bar of 60 s, and 1 price a pixel, upside down like a screen.
const map = {
  x: (t) => t / 6,
  y: (p) => 1000 - p,
  t: (x) => x * 6,
  p: (y) => 1000 - y,
}

const press = (key, mods = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })
  act(() => { window.dispatchEvent(e) })
  return e
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('movedPx', () => {
  it('moves both anchors by the same time and price', () => {
    const d = movedPx(line('a'), map, 10, -5)
    expect(d.a).toEqual({ t: 1060, p: 105 })
    expect(d.b).toEqual({ t: 2060, p: 115 })
  })
})

describe('arrow keys on a chart', () => {
  const keys = (over) => {
    const props = {
      drag: { current: null }, pickedId: 'a', setPickedId: vi.fn(), setPickedInd: vi.fn(),
      setCross: vi.fn(), setSelected: vi.fn(), setPickedLevel: vi.fn(),
      setLevelDrag: vi.fn(), setEntryDrag: vi.fn(), cancelDrawing: vi.fn(),
      onDiscardPosition: vi.fn(),
      active: true, map, drawings: [line('a')], showDrawings: true,
      onAddDrawing: vi.fn(), onCopyDrawing: vi.fn(), copiedDrawing: () => null,
      onUpdateDrawing: vi.fn(),
      ...over,
    }
    renderHook(() => useChartKeys(props))
    return props
  }

  it('moves the picked drawing a pixel each way', () => {
    const p = keys()
    const moved = (key) => {
      p.onUpdateDrawing.mockClear()
      const e = press(key)
      expect(e.defaultPrevented).toBe(true)
      return p.onUpdateDrawing.mock.calls[0][0].a
    }
    expect(moved('ArrowRight')).toEqual({ t: 1000 + NUDGE_PX * 6, p: 100 })
    expect(moved('ArrowLeft')).toEqual({ t: 1000 - NUDGE_PX * 6, p: 100 })
    expect(moved('ArrowUp')).toEqual({ t: 1000, p: 100 + NUDGE_PX })
    expect(moved('ArrowDown')).toEqual({ t: 1000, p: 100 - NUDGE_PX })
  })

  it('moves ten times as far with Shift', () => {
    const p = keys()
    press('ArrowRight', { shiftKey: true })
    expect(p.onUpdateDrawing.mock.calls[0][0].a).toEqual({ t: 1000 + NUDGE_FAR_PX * 6, p: 100 })
  })

  it('leaves the keys alone with nothing picked, on another chart, or with Ctrl or Alt', () => {
    for (const over of [{ pickedId: null }, { active: false }, { showDrawings: false }]) {
      const p = keys(over)
      const e = press('ArrowRight')
      expect(p.onUpdateDrawing).not.toHaveBeenCalled()
      expect(e.defaultPrevented).toBe(false)
      cleanup()
    }
    const p = keys()
    press('ArrowRight', { ctrlKey: true })
    press('ArrowRight', { altKey: true })
    expect(p.onUpdateDrawing).not.toHaveBeenCalled()
  })

  it('does not move a line the mouse is carrying', () => {
    const p = keys({ drag: { current: { zone: 'drawing' } } })
    press('ArrowRight')
    expect(p.onUpdateDrawing).not.toHaveBeenCalled()
  })

  it('does not move it while a figure is typed', () => {
    const p = keys()
    const input = document.createElement('input')
    document.body.appendChild(input)
    const e = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    act(() => { input.dispatchEvent(e) })
    expect(p.onUpdateDrawing).not.toHaveBeenCalled()
    input.remove()
  })
})

describe('undoing a nudge', () => {
  // The chart and the store together, the way a pane wires them.
  const wired = () => {
    const store = renderHook(() => useDrawings())
    act(() => store.result.current.addDrawing('BTC', line('a')))
    const chart = renderHook(() => useChartKeys({
      drag: { current: null }, pickedId: 'a', setPickedId: vi.fn(), setPickedInd: vi.fn(),
      setCross: vi.fn(), setSelected: vi.fn(), setPickedLevel: vi.fn(),
      setLevelDrag: vi.fn(), setEntryDrag: vi.fn(), cancelDrawing: vi.fn(),
      onDiscardPosition: vi.fn(),
      active: true, map, drawings: store.result.current.drawingsOn('BTC'), showDrawings: true,
      onUpdateDrawing: (d, g) => store.result.current.updateDrawing('BTC', d, g),
    }))
    const rerender = () => chart.rerender()
    return { at: () => store.result.current.drawingsOn('BTC')[0].a, rerender }
  }

  it('puts back a held key in one step, and two taps in two', () => {
    const w = wired()
    press('ArrowRight'); w.rerender()
    press('ArrowRight', { repeat: true }); w.rerender()
    press('ArrowRight', { repeat: true }); w.rerender()
    expect(w.at().t).toBe(1000 + 3 * NUDGE_PX * 6)
    press('ArrowUp'); w.rerender()
    expect(w.at()).toEqual({ t: 1000 + 3 * NUDGE_PX * 6, p: 100 + NUDGE_PX })

    press('z', { ctrlKey: true })
    expect(w.at()).toEqual({ t: 1000 + 3 * NUDGE_PX * 6, p: 100 })
    press('z', { ctrlKey: true })
    expect(w.at()).toEqual({ t: 1000, p: 100 })
  })
})

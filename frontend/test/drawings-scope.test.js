/**
 * Where a drawing shows, and the rule the whole setting rests on: flipping the
 * rail's switch must never rearrange work that is already on the charts.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { chartKind, useDrawings } from '../src/features/chart/lib/useDrawings.js'

const KEY = 'tb.drawings.v1'
// Enough of a drawing to survive loadDrawings, which drops anything whose
// anchors are not a time and a price.
const line = (id, extra = {}) => ({
  id, tool: 'hline', a: { t: 1, p: 100 }, b: { t: 2, p: 100 }, ...extra,
})

beforeEach(() => localStorage.clear())

describe('useDrawings scope', () => {
  // A mark belongs to the chart it was made on unless the rail says otherwise,
  // which is the rule the indicators already follow.
  it('starts on the chart it was drawn on', () => {
    const { result } = renderHook(() => useDrawings())
    expect(result.current.drawScope).toBe('own')

    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(1)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(0)
  })

  it('shares a drawing made while the rail is linked', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))

    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(1)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(1)
    expect(result.current.drawingsOn('BTCUSDT', 3)).toHaveLength(1)
  })

  it('keeps a drawing made while the rail is unlinked to its own chart', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))

    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(1)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(0)
  })

  // The rule the user asked for: the switch decides the next drawing and
  // nothing else.
  it('does not reach back when the switch is flipped', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('shared'), 0))
    act(() => result.current.setDrawScope('own'))
    act(() => result.current.addDrawing('BTCUSDT', line('own'), 0))

    // The one drawn while linked still shows everywhere.
    expect(result.current.drawingsOn('BTCUSDT', 1).map((d) => d.id)).toEqual(['shared'])
    expect(result.current.drawingsOn('BTCUSDT', 0).map((d) => d.id))
      .toEqual(['shared', 'own'])

    // And flipping back does not free the one drawn while unlinked.
    act(() => result.current.setDrawScope('all'))
    expect(result.current.drawingsOn('BTCUSDT', 1).map((d) => d.id)).toEqual(['shared'])
  })

  // Everything drawn before this setting existed carries no timeframe.
  it('shows work made before the setting existed, whatever the switch says', () => {
    localStorage.setItem(KEY, JSON.stringify({ BTCUSDT: [line('old')] }))
    const { result } = renderHook(() => useDrawings())

    expect(result.current.drawingsOn('BTCUSDT', 1).map((d) => d.id)).toEqual(['old'])
    expect(result.current.drawingsOn('BTCUSDT', 2).map((d) => d.id)).toEqual(['old'])
  })

  // The canvas repaints when it is handed a different array, so filtering that
  // removes nothing has to hand back the same one.
  it('returns the same list when nothing is filtered out', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))

    const first = result.current.drawingsOn('BTCUSDT', 0)
    expect(result.current.drawingsOn('BTCUSDT', 0)).toBe(first)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toBe(first)
  })

  it('is empty for a symbol with nothing on it, and the same empty list each time', () => {
    const { result } = renderHook(() => useDrawings())
    const a = result.current.drawingsOn('ETHUSDT', 0)
    expect(a).toHaveLength(0)
    expect(result.current.drawingsOn('ETHUSDT', 1)).toBe(a)
  })
})

describe('removing under the switch', () => {
  // The switch is one question asked of every action: does this apply to every
  // chart of the pair, or to the one in front of me.
  it('takes a shared drawing off one chart when the rail says one chart', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))

    act(() => result.current.setDrawScope('own'))
    act(() => result.current.removeDrawing('BTCUSDT', 'a', 0))

    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(0)
    expect(result.current.drawingsOn('BTCUSDT', 1).map((d) => d.id)).toEqual(['a'])
    expect(result.current.drawingsOn('BTCUSDT', 2).map((d) => d.id)).toEqual(['a'])
  })

  it('takes it off every chart when the rail says every chart', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    act(() => result.current.removeDrawing('BTCUSDT', 'a', 0))

    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(0)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(0)
  })

  // A drawing that belongs to one chart is only on that chart, so there is
  // nothing to keep.
  it('throws away a drawing that already belonged to one chart', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    act(() => result.current.removeDrawing('BTCUSDT', 'a', 0))

    expect(result.current.drawingsBySym.BTCUSDT).toHaveLength(0)
  })

  // Same rule as everything else here: flipping the switch does not reach back.
  it('does not put it back when the switch goes the other way', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    act(() => result.current.setDrawScope('own'))
    act(() => result.current.removeDrawing('BTCUSDT', 'a', 0))
    act(() => result.current.setDrawScope('all'))

    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(0)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(1)
  })

  it('can be taken off each chart in turn', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    act(() => result.current.setDrawScope('own'))
    act(() => result.current.removeDrawing('BTCUSDT', 'a', 0))
    act(() => result.current.removeDrawing('BTCUSDT', 'a', 1))

    expect(result.current.drawingsOn('BTCUSDT', 0)).toHaveLength(0)
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(0)
    expect(result.current.drawingsOn('BTCUSDT', 2)).toHaveLength(1)
  })
})

// The bug that moved this from the timeframe to the slot: a line drawn on the
// 1h was gone on the 4h of the same chart, and flashed up for a frame over
// the 4h candles on the way back, because the list changed with the timeframe
// before the series did. "One chart only" means the chart, not its resolution.
describe('one chart is the pane, not its timeframe', () => {
  it('keeps a drawing on its own chart and off the chart beside it', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))

    expect(result.current.drawingsOn('BTCUSDT', 0).map((d) => d.id)).toEqual(['a'])
    expect(result.current.drawingsOn('BTCUSDT', 1)).toHaveLength(0)
  })

  // Written by the build that keyed on the timeframe. Nothing says which chart
  // it was on, so it goes back on all of them rather than staying hidden.
  it('shows a drawing saved against a timeframe on every chart', () => {
    localStorage.setItem(KEY, JSON.stringify({ BTCUSDT: [line('old', { tf: '1h', off: ['4h'] })] }))
    const { result } = renderHook(() => useDrawings())

    expect(result.current.drawingsOn('BTCUSDT', 0).map((d) => d.id)).toEqual(['old'])
    expect(result.current.drawingsOn('BTCUSDT', 1).map((d) => d.id)).toEqual(['old'])
    expect(result.current.drawingsBySym.BTCUSDT[0]).not.toHaveProperty('tf')
    expect(result.current.drawingsBySym.BTCUSDT[0]).not.toHaveProperty('off')
  })
})

// A trend line across a day of 1h candles means something else on a chart
// whose bars are spaced by price travelled, so the two kinds keep their own.
describe('time charts and range charts keep separate drawings', () => {
  it('keeps a line drawn on a time chart off the range chart, either scope', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('own'), 0, 'time'))
    act(() => result.current.setDrawScope('all'))
    act(() => result.current.addDrawing('BTCUSDT', line('shared'), 0, 'time'))

    expect(result.current.drawingsOn('BTCUSDT', 0, 'time').map((d) => d.id)).toEqual(['own', 'shared'])
    expect(result.current.drawingsOn('BTCUSDT', 0, 'range')).toHaveLength(0)
    expect(result.current.drawingsOn('BTCUSDT', 1, 'range')).toHaveLength(0)
  })

  it('keeps a line drawn on a range chart off the time chart', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('r'), 0, 'range'))

    expect(result.current.drawingsOn('BTCUSDT', 0, 'range').map((d) => d.id)).toEqual(['r'])
    expect(result.current.drawingsOn('BTCUSDT', 0, 'time')).toHaveLength(0)
  })

  // Saved before kinds existed: one tied to a range timeframe stays a range
  // drawing, and one with nothing on it was made on a time chart.
  it('reads the kind of an older drawing off what it was saved with', () => {
    localStorage.setItem(KEY, JSON.stringify({
      BTCUSDT: [line('r', { tf: '400r' }), line('t', { tf: '1h' }), line('bare')],
    }))
    const { result } = renderHook(() => useDrawings())

    expect(result.current.drawingsOn('BTCUSDT', 0, 'range').map((d) => d.id)).toEqual(['r'])
    expect(result.current.drawingsOn('BTCUSDT', 0, 'time').map((d) => d.id)).toEqual(['t', 'bare'])
  })

  // The series decides, not the timeframe: the timeframe changes on the
  // click and the series only when the new one lands.
  it('reads the kind off the series on screen before the timeframe', () => {
    expect(chartKind({ step: 0 }, '1h')).toBe('range')
    expect(chartKind({ step: 3600000 }, '400r')).toBe('time')
    expect(chartKind(undefined, '400r')).toBe('range')
    expect(chartKind(undefined, '1h')).toBe('time')
  })
})

// A line turned yellow says how the next one should look: picking the tool up
// again and getting white back means restyling every line one at a time.
describe('a tool\'s last style', () => {
  it('is what the next drawing from that tool comes out in, and only that tool', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    const a = result.current.drawingsOn('BTCUSDT', 0)[0]
    act(() => result.current.updateDrawing('BTCUSDT', { ...a, colour: '#f0b90b', width: 2.5 }))

    act(() => result.current.addDrawing('BTCUSDT', line('b'), 0))
    act(() => result.current.addDrawing('BTCUSDT', line('c', { tool: 'trend' }), 0))
    const [, b, c] = result.current.drawingsOn('BTCUSDT', 0)
    expect(b).toMatchObject({ colour: '#f0b90b', width: 2.5 })
    expect(c.colour).toBeUndefined()
  })

  it('is handed to the chart for the tool in hand, so the drag preview is in it too', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    const a = result.current.drawingsOn('BTCUSDT', 0)[0]
    act(() => result.current.updateDrawing('BTCUSDT', { ...a, colour: '#f0b90b' }))
    expect(result.current.toolStyle).toEqual({})
    act(() => result.current.setTool('hline'))
    expect(result.current.toolStyle).toEqual({ colour: '#f0b90b' })
  })

  it('is not learned from a move, and a reset to the defaults is learned as plain', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a', { colour: '#f0b90b' }), 0))
    const a = result.current.drawingsOn('BTCUSDT', 0)[0]
    act(() => result.current.updateDrawing('BTCUSDT', { ...a, a: { t: 1, p: 120 } }))
    act(() => result.current.setTool('hline'))
    expect(result.current.toolStyle).toEqual({})

    act(() => result.current.updateDrawing('BTCUSDT', { ...a, colour: '#ff9800' }))
    expect(result.current.toolStyle).toEqual({ colour: '#ff9800' })
    act(() => result.current.updateDrawing('BTCUSDT', { ...a, colour: undefined }))
    expect(result.current.toolStyle).toEqual({})
  })

  it('outlives the tab', () => {
    const first = renderHook(() => useDrawings())
    act(() => first.result.current.addDrawing('BTCUSDT', line('a'), 0))
    const a = first.result.current.drawingsOn('BTCUSDT', 0)[0]
    act(() => first.result.current.updateDrawing('BTCUSDT', { ...a, colour: '#f0b90b' }))
    first.unmount()

    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('b'), 0))
    expect(result.current.drawingsOn('BTCUSDT', 0).at(-1).colour).toBe('#f0b90b')
  })
})

describe('a tool\'s last price tag', () => {
  it('is what the next level from that tool comes out with', () => {
    const { result } = renderHook(() => useDrawings())
    act(() => result.current.addDrawing('BTCUSDT', line('a'), 0))
    const a = result.current.drawingsOn('BTCUSDT', 0)[0]
    act(() => result.current.updateDrawing('BTCUSDT', { ...a, priceTag: false }))
    act(() => result.current.addDrawing('BTCUSDT', line('b'), 0))
    expect(result.current.drawingsOn('BTCUSDT', 0).at(-1).priceTag).toBe(false)
  })
})

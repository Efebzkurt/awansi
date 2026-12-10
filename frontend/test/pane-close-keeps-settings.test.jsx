/**
 * Closing a chart, and what the charts left behind it keep.
 *
 * Each chart's colours, indicators and own drawings are stored by its place in
 * the row. Closing one moves the charts after it up a place, and their settings
 * used to stay behind: with a 1d chart on the left in its own colours and a
 * plain grey range chart beside it, closing the 1d chart put the range chart
 * on the left in the 1d chart's colours.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { usePaneLayout } from '../src/app/hooks/usePaneLayout.js'
import { usePanePrefs } from '../src/features/chart/lib/usePanePrefs.js'
import { useDrawings } from '../src/features/chart/lib/useDrawings.js'
import { slotClosed } from '../src/features/chart/lib/paneprefs.js'
import { drawingSlotClosed } from '../src/features/chart/lib/drawings.js'

const line = (id) => ({ id, tool: 'hline', a: { t: 1, p: 100 }, b: { t: 2, p: 100 } })

// The desk's three hooks, wired the way App wires them.
function useDesk() {
  const [panes, setPanes] = useState([
    { id: 'd', symbol: 'BTCUSDC', tf: '1d' },
    { id: 'r', symbol: 'BTCUSDC', tf: '100r' },
    { id: 'm', symbol: 'BTCUSDC', tf: '1m' },
  ])
  const [layoutId, setLayoutId] = useState('one-two')
  const [, setActiveId] = useState(null)
  const shelvedPanes = { current: [] }
  const prefs = usePanePrefs(0)
  const drawings = useDrawings()
  const market = { get: () => ({}) }
  const layout = usePaneLayout({
    panes, setPanes, setLayoutId, setActiveId, shelvedPanes,
    instBySym: {}, market, account: { venue: 'hyperliquid' },
    onClosed: (slot) => { prefs.closeSlot(slot); drawings.closeSlot(slot) },
  })
  return { panes, layoutId, prefs, drawings, layout }
}

const slotOf = (r, id) => r.current.panes.findIndex((p) => p.id === id)

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('closing a chart', () => {
  it('leaves each remaining chart in its own colours, indicators and drawings', () => {
    const { result: r } = renderHook(() => useDesk())
    const colourful = { up: '#00ff00' }
    const grey = { up: '#888888' }
    const oneMin = { up: '#0000ff' }
    act(() => r.current.prefs.changeColoursAt([0], colourful))
    act(() => r.current.prefs.changeColoursAt([1], grey))
    act(() => r.current.prefs.changeColoursAt([2], oneMin))
    const rangeInd = { ...r.current.prefs.indicatorsFor(1), marker: 'range' }
    act(() => r.current.prefs.setPaneIndicators(1, rangeInd))
    act(() => r.current.drawings.addDrawing('BTCUSDC', line('on-range'), 1))

    act(() => r.current.layout.closePane('d'))

    expect(r.current.panes.map((p) => p.id)).toEqual(['r', 'm'])
    expect(r.current.layoutId).toBe('split-v')
    const range = slotOf(r, 'r')
    const minute = slotOf(r, 'm')
    expect(r.current.prefs.coloursFor(range).up).toBe('#888888')
    expect(r.current.prefs.coloursFor(minute).up).toBe('#0000ff')
    expect(r.current.prefs.indicatorsFor(range).marker).toBe('range')
    expect(r.current.prefs.indicatorsFor(minute).marker).toBeUndefined()
    expect(r.current.drawings.drawingsOn('BTCUSDC', range).map((d) => d.id)).toEqual(['on-range'])
    expect(r.current.drawings.drawingsOn('BTCUSDC', minute)).toHaveLength(0)
  })

  it('moves nothing when the last chart in the row closes', () => {
    const { result: r } = renderHook(() => useDesk())
    act(() => r.current.prefs.changeColoursAt([0], { up: '#00ff00' }))
    act(() => r.current.prefs.changeColoursAt([1], { up: '#888888' }))
    act(() => r.current.layout.closePane('m'))
    expect(r.current.prefs.coloursFor(0).up).toBe('#00ff00')
    expect(r.current.prefs.coloursFor(1).up).toBe('#888888')
  })
})

describe('slotClosed', () => {
  it('drops the closed slot and moves the later ones up', () => {
    expect(slotClosed({ 0: 'a', 1: 'b', 2: 'c', 3: 'shelved' }, 1))
      .toEqual({ 0: 'a', 1: 'c', 2: 'shelved' })
  })

  it('hands back the same map when nothing moves', () => {
    const m = { 0: 'a', 1: 'b' }
    expect(slotClosed(m, 2)).toBe(m)
  })
})

describe('drawingSlotClosed', () => {
  it('moves a drawing kept to a later chart up with it', () => {
    expect(drawingSlotClosed({ id: 'x', slot: 2 }, 0).slot).toBe(1)
  })

  // Hidden work is worse than a line somebody has to take off again.
  it('shares a drawing kept to the closed chart rather than hiding it', () => {
    const d = drawingSlotClosed({ id: 'x', slot: 0 }, 0)
    expect('slot' in d).toBe(false)
  })

  it('moves where a shared drawing was taken off', () => {
    expect(drawingSlotClosed({ id: 'x', offSlots: [0, 2] }, 0).offSlots).toEqual([1])
    expect('offSlots' in drawingSlotClosed({ id: 'x', offSlots: [1] }, 1)).toBe(false)
  })

  it('leaves a drawing before the closed chart as it was', () => {
    const d = { id: 'x', slot: 0, offSlots: [0] }
    expect(drawingSlotClosed(d, 1)).toBe(d)
  })
})

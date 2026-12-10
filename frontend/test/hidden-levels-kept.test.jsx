/**
 * The position's levels pressed off on a chart stay off.
 *
 * Pressing ENT, TP or SL off on one chart used to last only as long as the
 * position did: the set lived in the chart and was emptied when the position
 * closed, so the next trade on that chart opened with every line drawn again.
 * It is kept per chart now, beside the chart's indicators, and survives a
 * reload and a chart closed before it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { usePanePrefs } from '../src/features/chart/lib/usePanePrefs.js'
import {
  HIDDEN_PANES_KEY, loadHiddenLevels, readHiddenLevels,
} from '../src/features/chart/lib/paneprefs.js'
import { toggled } from '../src/features/chart/engine/scalePills.js'

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

describe('the levels pressed off on a chart', () => {
  it('come back after a reload, on the chart they were pressed on', () => {
    const first = renderHook(() => usePanePrefs(0))
    act(() => first.result.current.setPaneHiddenLevels(1, (prev) => toggled(prev, 'pos.sl')))
    act(() => first.result.current.setPaneHiddenLevels(1, (prev) => toggled(prev, 'pos.entry')))
    first.unmount()

    const again = renderHook(() => usePanePrefs(0))
    expect([...again.result.current.hiddenLevelsFor(1)].sort()).toEqual(['pos.entry', 'pos.sl'])
    expect(again.result.current.hiddenLevelsFor(0).size).toBe(0)
  })

  it('come back on when pressed again, and leave nothing stored', () => {
    const { result } = renderHook(() => usePanePrefs(0))
    act(() => result.current.setPaneHiddenLevels(0, (prev) => toggled(prev, 'pos.tp')))
    act(() => result.current.setPaneHiddenLevels(0, (prev) => toggled(prev, 'pos.tp')))
    expect(result.current.hiddenLevelsFor(0).size).toBe(0)
    expect(loadHiddenLevels()).toEqual({})
  })

  it('move up a place with their chart when one before it is closed', () => {
    const { result } = renderHook(() => usePanePrefs(0))
    act(() => result.current.setPaneHiddenLevels(2, new Set(['pos.tp'])))
    act(() => result.current.closeSlot(0))
    expect([...result.current.hiddenLevelsFor(1)]).toEqual(['pos.tp'])
    expect(result.current.hiddenLevelsFor(2).size).toBe(0)
  })

  it('keep the same set while nothing on the chart changes', () => {
    const { result, rerender } = renderHook(() => usePanePrefs(0))
    act(() => result.current.setPaneHiddenLevels(0, new Set(['pos.sl'])))
    const before = result.current.hiddenLevelsFor(0)
    rerender()
    expect(result.current.hiddenLevelsFor(0)).toBe(before)
  })
})

describe('readHiddenLevels', () => {
  it('keeps the three level keys and drops anything else', () => {
    expect(readHiddenLevels({ 0: ['pos.sl', 'pd.high', 7], 1: 'pos.tp', 2: [] })).toEqual({ 0: ['pos.sl'] })
    expect(readHiddenLevels(null)).toEqual({})
  })

  it('opens on nothing hidden from a value it cannot read', () => {
    localStorage.setItem(HIDDEN_PANES_KEY, '{not json')
    expect(loadHiddenLevels()).toEqual({})
  })
})

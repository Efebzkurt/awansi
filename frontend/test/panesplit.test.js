/**
 * The borders between charts, and how far they are let go.
 *
 * Read off the same cells the layout picker draws, so these are the checks
 * that a layout gets the borders its picture shows, and that no drag leaves a
 * pane too small to read.
 */
import { afterEach, describe, it, expect } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { LAYOUTS } from '../src/features/chart/LayoutPicker.jsx'
import {
  bordersOf, clampSplit, readSplits, rowGripTop, rowTracksFor, snapSplit, tracksFor,
  usePaneSplit, MIN_PANE_W,
} from '../src/features/chart/lib/panesplit.js'

const layout = (id) => LAYOUTS.find((l) => l.id === id)

describe('bordersOf', () => {
  it('gives a single chart nothing to drag', () => {
    expect(bordersOf(layout('single'))).toEqual({ x: false, rows: [] })
  })

  it('gives Two Across a column border and Two Down a row border', () => {
    expect(bordersOf(layout('split-v'))).toEqual({ x: true, rows: [] })
    expect(bordersOf(layout('split-h'))).toEqual({
      x: false, rows: [{ key: 'y', from: 0, to: 2 }],
    })
  })

  it('runs the row border of One and Two down the right-hand column only', () => {
    expect(bordersOf(layout('one-two'))).toEqual({
      x: true, rows: [{ key: 'y', from: 1, to: 2 }],
    })
  })

  // Four had one row border the width of the grid: the bottom right chart
  // made taller made the bottom left one taller with it.
  it('gives each column of Four a row border of its own', () => {
    expect(bordersOf(layout('quad'))).toEqual({
      x: true,
      rows: [{ key: 'yl', from: 0, to: 1 }, { key: 'y', from: 1, to: 2 }],
    })
  })
})

describe('rowTracksFor', () => {
  const quad = bordersOf(layout('quad')).rows

  it('writes two tracks for one row border', () => {
    expect(rowTracksFor(bordersOf(layout('split-h')).rows, { y: 0.3, yl: 0.5 }))
      .toEqual({ tracks: tracksFor(0.3), step: null })
  })

  it('writes two tracks for two row borders that are level', () => {
    expect(rowTracksFor(quad, { y: 0.4, yl: 0.4 })).toEqual({ tracks: tracksFor(0.4), step: null })
  })

  it('divides at both when the columns differ, and says which is higher', () => {
    expect(rowTracksFor(quad, { y: 0.3, yl: 0.5 })).toEqual({
      tracks: 'minmax(0, 3000fr) minmax(0, 2000fr) minmax(0, 5000fr)', step: 'r',
    })
    expect(rowTracksFor(quad, { y: 0.5, yl: 0.3 }).step).toBe('l')
  })

  it('has nothing to say with no row border', () => {
    expect(rowTracksFor([], { y: 0.5, yl: 0.5 })).toEqual({ tracks: null, step: null })
  })
})

describe('rowGripTop', () => {
  it('centres on the one gap of two tracks, and on either gap of three', () => {
    expect(rowGripTop(0.4, null, false)).toBe('calc((100% - 1px) * 0.4 - 3px)')
    expect(rowGripTop(0.3, 'r', false)).toBe('calc((100% - 2px) * 0.3 - 3px)')
    expect(rowGripTop(0.5, 'r', true)).toBe('calc((100% - 2px) * 0.5 - 2px)')
  })
})

describe('snapSplit', () => {
  it('puts a border let go near the other column level with it', () => {
    expect(snapSplit(0.505, 0.5, 1000)).toBe(0.5)
    expect(snapSplit(0.52, 0.5, 1000)).toBe(0.52)
    expect(snapSplit(0.52, null, 1000)).toBe(0.52)
  })
})

describe('the kept splits', () => {
  afterEach(() => localStorage.removeItem('tb.split.v1'))

  it('starts the left column of Four where the one border used to be', () => {
    localStorage.setItem('tb.split.v1', JSON.stringify({ quad: { y: 0.3 } }))
    expect(readSplits().quad).toEqual({ y: 0.3, yl: 0.3 })
  })

  it('leaves the bottom left chart where it is when the bottom right one is dragged', () => {
    const grid = document.createElement('div')
    grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1200, height: 800 })
    const { result } = renderHook(() => usePaneSplit('quad'))
    result.current.gridRef.current = grid
    act(() => result.current.onGrip('y', { button: 0, preventDefault() {} }, result.current.yl))
    act(() => { document.dispatchEvent(new MouseEvent('mousemove', { clientX: 900, clientY: 240 })) })
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })
    expect(result.current.y).toBeCloseTo(0.3)
    expect(result.current.yl).toBe(0.5)
  })
})

describe('clampSplit', () => {
  it('leaves a fraction inside the floors where it is', () => {
    expect(clampSplit(0.3, 1600, MIN_PANE_W)).toBe(0.3)
  })

  it('stops either pane at its floor', () => {
    expect(clampSplit(0.01, 1000, 240)).toBe(0.24)
    expect(clampSplit(0.99, 1000, 240)).toBe(0.76)
  })

  // A 1536 laptop with the watchlist open left the charts 788px. At a 420
  // floor that pinned the border to the middle, and a drag either way did
  // nothing.
  it('lets the border move on a grid a laptop leaves the charts', () => {
    expect(clampSplit(0.3, 788, MIN_PANE_W)).toBeLessThan(0.45)
    expect(clampSplit(0.7, 788, MIN_PANE_W)).toBeGreaterThan(0.55)
  })

  it('splits down the middle a grid too small for both floors', () => {
    expect(clampSplit(0.1, 300, 240)).toBe(0.5)
  })

  it('answers the middle when there is nothing to measure', () => {
    expect(clampSplit(0.3, 0, 240)).toBe(0.5)
    expect(clampSplit(NaN, 1000, 240)).toBe(0.5)
  })
})

describe('tracksFor', () => {
  it('writes two zero-floored tracks whose factors add up past one', () => {
    expect(tracksFor(0.37)).toBe('minmax(0, 3700fr) minmax(0, 6300fr)')
    expect(tracksFor(0.5)).toBe('minmax(0, 5000fr) minmax(0, 5000fr)')
  })
})

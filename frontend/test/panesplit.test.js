/**
 * The borders between charts, and how far they are let go.
 *
 * Read off the same cells the layout picker draws, so these are the checks
 * that a layout gets the borders its picture shows, and that no drag leaves a
 * pane too small to read.
 */
import { describe, it, expect } from 'vitest'
import { LAYOUTS } from '../src/features/chart/LayoutPicker.jsx'
import { bordersOf, clampSplit, tracksFor, MIN_PANE_W } from '../src/features/chart/lib/panesplit.js'

const layout = (id) => LAYOUTS.find((l) => l.id === id)

describe('bordersOf', () => {
  it('gives a single chart nothing to drag', () => {
    expect(bordersOf(layout('single'))).toEqual({ x: false, y: false, yFrom: 0 })
  })

  it('gives Two Across a column border and Two Down a row border', () => {
    expect(bordersOf(layout('split-v'))).toMatchObject({ x: true, y: false })
    expect(bordersOf(layout('split-h'))).toMatchObject({ x: false, y: true, yFrom: 0 })
  })

  it('runs the row border of One and Two down the right-hand column only', () => {
    expect(bordersOf(layout('one-two'))).toEqual({ x: true, y: true, yFrom: 1 })
  })

  it('runs the row border of Four the whole width', () => {
    expect(bordersOf(layout('quad'))).toEqual({ x: true, y: true, yFrom: 0 })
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

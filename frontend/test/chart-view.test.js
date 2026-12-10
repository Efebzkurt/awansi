/**
 * Where a pane's view goes when the front of its series moves.
 *
 * The failure this guards drew nothing wrong that a test of the paint could
 * see: a price axis, a live price tag, and no candles, on a chart that had
 * been left alone long enough for its socket to be replaced. The view was
 * pointing at bars the series no longer had, and only a wheel brought it back.
 */
import { describe, it, expect } from 'vitest'
import { holdView } from '../src/features/chart/engine/view.js'

const STEP = 60_000
const PAGE = 1500
const NOW = 1_800_000_000_000 - (1_800_000_000_000 % STEP)

// A timed series ending at `end`, `n` bars long. holdView reads only these three.
const series = (n, end = NOW) => ({ t0: end - (n - 1) * STEP, step: STEP, n })

describe('holdView', () => {
  it('leaves the view alone when the front has not moved', () => {
    const v = { start: 2780, count: 220 }
    const s = series(3000)
    expect(holdView(v, s.t0, s)).toBe(v)
  })

  it('leaves it alone with nothing to measure from', () => {
    const v = { start: 2780, count: 220 }
    expect(holdView(v, null, series(3000))).toBe(v)
    expect(holdView(v, 0, { t0: 5, step: 0, n: 3000 })).toBe(v)
  })

  it('moves right by a page of older history, onto the same bars', () => {
    const before = series(PAGE)
    const after = series(2 * PAGE)
    const v = holdView({ start: 1280, count: 220 }, before.t0, after)
    expect(v).toEqual({ start: 1280 + PAGE, count: 220 })
  })

  // The bug. Two pages loaded and the view zoomed near the live edge, then the
  // repair after a reconnect replaces the series with one fresh page that has
  // also moved on by the ten minutes somebody was away.
  it('moves left when a refetch starts the series later, onto the same bars', () => {
    const away = 10
    const before = series(2 * PAGE)
    const after = series(PAGE, NOW + away * STEP)
    const v = holdView({ start: 2780, count: 220 }, before.t0, after)

    // Left where it was, the window started beyond the last bar there is.
    expect(2780).toBeGreaterThan(after.n)
    expect(v.start).toBe(2780 - PAGE - away)
    // And it is the same moment: bar `start` opens at the same time in both.
    expect(after.t0 + v.start * STEP).toBe(before.t0 + 2780 * STEP)
  })

  it('lands on the same moment through the refetch and the page after it', () => {
    const before = series(2 * PAGE)
    const refetched = series(PAGE, NOW + 5 * STEP)
    const paged = series(2 * PAGE, NOW + 5 * STEP)

    let v = { start: 2780, count: 220 }
    v = holdView(v, before.t0, refetched)
    v = holdView(v, refetched.t0, paged)
    expect(paged.t0 + v.start * STEP).toBe(before.t0 + 2780 * STEP)
    expect(v.start).toBeLessThan(paged.n)
  })

  it('goes to the live edge when the moment is no longer in the series at all', () => {
    const before = series(2 * PAGE)
    // Away for longer than the page that came back covers.
    const after = series(PAGE, NOW + 2 * PAGE * STEP)
    const v = holdView({ start: 2780, count: 220 }, before.t0, after)
    expect(v).toEqual({ start: PAGE - 220 * 0.88, count: 220 })
  })

  it('never leaves a window with no bars in it', () => {
    const before = series(10 * PAGE)
    for (const away of [0, 1, 60, PAGE, 3 * PAGE, 20 * PAGE]) {
      for (const start of [-100, 0, 700, 9 * PAGE, 10 * PAGE - 200]) {
        const after = series(PAGE, NOW + away * STEP)
        const v = holdView({ start, count: 220 }, before.t0, after)
        expect(v.start < after.n && v.start + v.count > 0, `${away}/${start}`).toBe(true)
      }
    }
  })
})

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Where the charts in a layout divide, dragged by the border between them.
 *
 * The ladder and the watchlist could always be pulled wider, and the charts
 * beside them could not, so a big chart with two small ones next to it was
 * always cut exactly down the middle whatever was on it. This is the same
 * gesture on the border between panes.
 *
 * A fraction of the grid rather than a width in pixels, because the grid is
 * what is left of the window after the two columns, and a chart set to 900px
 * on one screen is wider than the whole grid on another. Kept per layout: the
 * big chart of One and Two wants a different share from either half of Two
 * Across, and dragging one should not move the other.
 *
 * Kept in this browser, beside the column widths, rather than in the workspace
 * the account carries. It is a decision about this screen.
 */

const KEY = 'tb.split.v1'

// The least a pane is dragged down to.
//
// The width is the narrowest the pane's header still says what it is. At 420
// its last container query in grid.css has dropped the price and cut the
// symbol to its base, and that header measured whole down to about 310: BTC
// and every timeframe button, with nothing cut. 340 leaves room for a longer
// base than BTC. It was 240, which let a chart be dragged down to a strip of
// buttons with no name on it.
//
// It was then 420, which locked the border dead centre on a grid under 840,
// a 1536 laptop with the watchlist open among them: both charts sat at 394,
// under the floor already, and neither could be dragged either way.
export const MIN_PANE_W = 340
export const MIN_PANE_H = 140

/**
 * Which borders a layout has to drag, read off the cells it is drawn from so a
 * layout added to the picker gets its borders without being listed here too.
 *
 * `x` is the border between the two columns. `rows` are the borders between
 * the two rows, one for each run of columns a top cell covers: the whole width
 * in Two Down, only the right-hand column in One and Two, where the chart on
 * the left runs the full height, and one per column in Four.
 *
 * Four had one border the width of the grid, so making the bottom right chart
 * taller made the bottom left one taller with it. Each column's border is its
 * own now, and the two are dragged apart.
 *
 * Each row border carries the key its fraction is kept under: `y` for the one
 * that reaches the right-hand edge, which is the key the single border was
 * always kept under, and `yl` for one that stops at the column border.
 *
 * @param {{cells: number[][]}} layout
 * @returns {{x: boolean, rows: {key: 'y' | 'yl', from: number, to: number}[]}}
 */
export function bordersOf(layout) {
  const cells = layout?.cells || []
  const rows = cells
    .filter(([, r, , h]) => r === 0 && h === 1)
    .map(([c, , w]) => ({ key: c + w === 2 ? 'y' : 'yl', from: c, to: c + w }))
    .sort((a, b) => a.from - b.from)
  return { x: cells.some(([, , w]) => w === 1), rows }
}

/**
 * The row tracks for a layout's row borders, and which way they step.
 *
 * One border, or two at the same height, is two tracks. Two at different
 * heights are three: the grid divides at both, and each column's charts span
 * the tracks on their side of their own border, see `.rows-step-l` in
 * grid.css. `step` says which column's border is the higher one.
 *
 * @param {{key: string}[]} rows
 * @param {{y: number, yl: number}} split
 * @returns {{tracks: string | null, step: 'l' | 'r' | null}}
 */
export function rowTracksFor(rows, split) {
  if (!rows.length) return { tracks: null, step: null }
  if (rows.length === 1 || split.yl === split.y) {
    return { tracks: tracksFor(split[rows[rows.length - 1].key]), step: null }
  }
  const a = Math.round(Math.min(split.yl, split.y) * 10000)
  const b = Math.round(Math.max(split.yl, split.y) * 10000)
  return {
    tracks: `minmax(0, ${a}fr) minmax(0, ${b - a}fr) minmax(0, ${10000 - b}fr)`,
    step: split.yl < split.y ? 'l' : 'r',
  }
}

/**
 * Where a row border's grip sits, from the top of the grid. With two tracks
 * there is one pixel of gap; with three there are two, and the lower border
 * is the second of them.
 */
export function rowGripTop(frac, step, lower) {
  if (!step) return `calc((100% - 1px) * ${frac} - 3px)`
  return `calc((100% - 2px) * ${frac} - ${lower ? 2 : 3}px)`
}

// How close a row border has to be let go to the other column's, in pixels,
// before it is put level with it. Two borders a pixel apart read as a mistake,
// and level is the one place a hand cannot put one exactly.
export const SNAP_PX = 6

/**
 * A row border's fraction, put level with the other column's when it is
 * within SNAP_PX of it.
 */
export function snapSplit(frac, other, size) {
  if (other == null || !(size > 0)) return frac
  return Math.abs(frac - other) * size <= SNAP_PX ? other : frac
}

/**
 * A dragged fraction, held back so neither pane on either side of it goes
 * below its floor. A grid too small to give both panes their floor is split
 * down the middle rather than letting one of them have all of it.
 */
export function clampSplit(frac, size, minPx) {
  if (!(size > 0) || !Number.isFinite(frac)) return 0.5
  const lo = Math.min(0.5, minPx / size)
  return Math.min(1 - lo, Math.max(lo, frac))
}

/**
 * The two tracks for a fraction, as fr. Scaled up from the fraction itself:
 * flex factors that add up to less than one leave the rest of the grid empty,
 * and 0.37 and 0.63 do not always add up to exactly one in floating point.
 */
export function tracksFor(frac) {
  const a = Math.round(frac * 10000)
  return `minmax(0, ${a}fr) minmax(0, ${10000 - a}fr)`
}

export function readSplits() {
  try {
    const doc = JSON.parse(localStorage.getItem(KEY) || '{}')
    if (!doc || typeof doc !== 'object') return {}
    const out = {}
    for (const [id, s] of Object.entries(doc)) {
      const ok = (n) => Number.isFinite(n) && n > 0 && n < 1
      if (s && (ok(s.x) || ok(s.y) || ok(s.yl))) {
        out[id] = {}
        if (ok(s.x)) out[id].x = s.x
        if (ok(s.y)) out[id].y = s.y
        if (ok(s.yl)) out[id].yl = s.yl
      }
    }
    // Four kept one row border under `y` before each column had its own. The
    // left column's starts where that border was, so nothing moves on the
    // first load after.
    if (out.quad?.y && !out.quad.yl) out.quad.yl = out.quad.y
    return out
  } catch {
    // Private mode, or a value some older build wrote: an even split is fine.
    return {}
  }
}

function writeSplits(splits) {
  try { localStorage.setItem(KEY, JSON.stringify(splits)) } catch { /* private mode */ }
}

/**
 * @param {string} layoutId
 * @returns {{
 *   gridRef: import('react').RefObject<HTMLElement>,
 *   x: number, y: number, yl: number,
 *   dragging: 'x' | 'y' | 'yl' | null,
 *   onGrip: (axis: 'x' | 'y' | 'yl', e: MouseEvent, snapTo?: number) => void,
 *   onReset: (axis: 'x' | 'y' | 'yl') => void,
 * }}
 */
export function usePaneSplit(layoutId) {
  const [splits, setSplits] = useState(readSplits)
  const [dragging, setDragging] = useState(null)
  const gridRef = useRef(null)
  const drag = useRef(null)

  // `snapTo` is the other column's row border, for a row border that has one.
  const onGrip = useCallback((axis, e, snapTo = null) => {
    if (e.button !== 0) return
    // No text selected across the panes on the way past.
    e.preventDefault()
    drag.current = { axis, layoutId, snapTo }
    setDragging(axis)
  }, [layoutId])

  // A double click puts the border back in the middle, which is the one place a
  // hand cannot put it exactly.
  const onReset = useCallback((axis) => {
    setSplits((prev) => {
      const own = { ...prev[layoutId] }
      delete own[axis]
      const next = { ...prev, [layoutId]: own }
      writeSplits(next)
      return next
    })
  }, [layoutId])

  // On the document rather than on the grip, as the column widths are, and for
  // the same reason: a pointer moving faster than the layout leaves the grip
  // behind.
  useEffect(() => {
    const onMove = (e) => {
      const d = drag.current
      const el = gridRef.current
      if (!d || !el) return
      const r = el.getBoundingClientRect()
      const frac = d.axis === 'x'
        ? clampSplit((e.clientX - r.left) / r.width, r.width, MIN_PANE_W)
        : snapSplit(clampSplit((e.clientY - r.top) / r.height, r.height, MIN_PANE_H), d.snapTo, r.height)
      setSplits((prev) => ({
        ...prev,
        [d.layoutId]: { ...prev[d.layoutId], [d.axis]: frac },
      }))
    }
    const onUp = () => {
      if (!drag.current) return
      drag.current = null
      setDragging(null)
      // Written on release, not on every frame of the drag.
      setSplits((s) => {
        writeSplits(s)
        return s
      })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [])

  return {
    gridRef,
    x: splits[layoutId]?.x ?? 0.5,
    y: splits[layoutId]?.y ?? 0.5,
    // Not the right-hand border's when it is unset: the point of a border per
    // column is that dragging one leaves the other where it is.
    yl: splits[layoutId]?.yl ?? 0.5,
    dragging,
    onGrip,
    onReset,
  }
}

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
 * `x` is the border between the two columns, `y` the one between the two rows.
 * `yFrom` is the column the row border starts at: the width of the grid in
 * Four, and only the right-hand column in One and Two, where the chart on the
 * left runs the full height and has no row border to drag.
 *
 * @param {{cells: number[][]}} layout
 */
export function bordersOf(layout) {
  const cells = layout?.cells || []
  const halfWide = cells.filter(([, , w]) => w === 1)
  const halfHigh = cells.filter(([, , , h]) => h === 1)
  return {
    x: halfWide.length > 0,
    y: halfHigh.length > 0,
    yFrom: halfHigh.length ? Math.min(...halfHigh.map(([c]) => c)) : 0,
  }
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

function readSplits() {
  try {
    const doc = JSON.parse(localStorage.getItem(KEY) || '{}')
    if (!doc || typeof doc !== 'object') return {}
    const out = {}
    for (const [id, s] of Object.entries(doc)) {
      const ok = (n) => Number.isFinite(n) && n > 0 && n < 1
      if (s && (ok(s.x) || ok(s.y))) {
        out[id] = {}
        if (ok(s.x)) out[id].x = s.x
        if (ok(s.y)) out[id].y = s.y
      }
    }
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
 *   x: number, y: number,
 *   dragging: 'x' | 'y' | null,
 *   onGrip: (axis: 'x' | 'y', e: MouseEvent) => void,
 *   onReset: (axis: 'x' | 'y') => void,
 * }}
 */
export function usePaneSplit(layoutId) {
  const [splits, setSplits] = useState(readSplits)
  const [dragging, setDragging] = useState(null)
  const gridRef = useRef(null)
  const drag = useRef(null)

  const onGrip = useCallback((axis, e) => {
    if (e.button !== 0) return
    // No text selected across the panes on the way past.
    e.preventDefault()
    drag.current = { axis, layoutId }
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
        : clampSplit((e.clientY - r.top) / r.height, r.height, MIN_PANE_H)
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
    dragging,
    onGrip,
    onReset,
  }
}

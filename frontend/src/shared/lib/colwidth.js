import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A column the reader can drag wider or narrower, remembered between sessions.
 *
 * Written once and used by both right-hand columns. The watchlist had this to
 * itself, and the ladder beside it did not, which is the sort of difference
 * nobody decides on purpose: they are two panels in the same row, dragged by
 * the same hand, for the same reason, one of them is what you are reading
 * right now and the other one can give up the room. A chart's price axis is
 * the third, for the same reasons again.
 *
 * Without a key nothing is remembered: the width is the initial one on every
 * load, and a drag lasts as long as the component holding it.
 *
 * `edge` is the side the grip is on. A column right of the chart is dragged
 * by its left edge, so leftward is wider; one left of the chart by its right
 * edge, so rightward is. It can change while mounted: a widget moves.
 *
 * @param {{key?: string, min: number, max: number, initial: number, edge?: 'left'|'right'}} spec
 * @returns {[number, (e: MouseEvent) => void, () => void]} the width, the
 *   grip's mousedown, and a reset to the initial width
 */
export function useColumnWidth({ key, min, max, initial, edge = 'left' }) {
  const edgeRef = useRef(edge)
  edgeRef.current = edge
  const [width, setWidth] = useState(() => {
    if (!key) return initial
    try {
      // A width saved outside the bounds is brought to the nearer one rather
      // than thrown away: a ceiling lowered under a column dragged wide should
      // leave it as wide as it may be, not snap it back to the start.
      const s = localStorage.getItem(key)
      const n = Number(s)
      if (s && isFinite(n) && n > 0) return Math.min(max, Math.max(min, n))
    } catch {
      /* private mode: the default is a fine answer */
    }
    return initial
  })

  const drag = useRef(null)

  // `drawn`, where given, is the width the column is drawn at, which the row
  // may hold under the kept one when it is short of room. A drag starts from
  // what is on screen: from the kept width, the first stretch of it would
  // only use up the difference and the edge would not move under the pointer.
  const onGrip = useCallback((e, drawn) => {
    e.preventDefault()
    const from = drawn > 0 ? Math.min(max, Math.max(min, Math.round(drawn))) : width
    drag.current = { x: e.clientX, w: from }
  }, [width, min, max])

  // Listened for on the document rather than on the handle, because a pointer
  // moving faster than the layout leaves the handle behind, and a resize that
  // stops when the mouse outruns it is a resize that fights you.
  useEffect(() => {
    const onMove = (e) => {
      const d = drag.current
      if (!d) return
      const moved = edgeRef.current === 'right' ? e.clientX - d.x : d.x - e.clientX
      setWidth(Math.min(max, Math.max(min, d.w + moved)))
    }
    const onUp = () => {
      if (!drag.current) return
      drag.current = null
      // Written on release rather than on every frame of the drag: this is one
      // decision, not sixty of them.
      setWidth((w) => {
        if (key) try { localStorage.setItem(key, String(w)) } catch { /* private mode */ }
        return w
      })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [key, min, max])

  // Back to where it started, and forgotten, so a default that changes later
  // reaches this column as well.
  const reset = useCallback(() => {
    setWidth(initial)
    if (key) try { localStorage.removeItem(key) } catch { /* private mode */ }
  }, [key, initial])

  return [width, onGrip, reset]
}

import { useCallback, useLayoutEffect, useState } from 'react'
import { fits } from './dock.js'

/** The gap between the row's columns: the gutter. */
export function restingGap(el) {
  const css = getComputedStyle(el)
  const g = parseFloat(css.getPropertyValue('--gutter'))
  return Number.isFinite(g) ? g : parseFloat(css.columnGap) || 0
}

/**
 * How the row of widgets stands for room, from the row as it is drawn.
 *
 * `over` is whether the widgets, each at no less than its floor, are wider
 * than the row: the row scrolls sideways then, and only then (see dock.css).
 * Watched rather than worked out, because what decides it is the window, the
 * widths dragged, and the floors together, and the browser has already done
 * that sum when it laid the row out.
 *
 * `roomFor(id)` is whether widget `id` would fit beside the others with every
 * widget at its floor. See fits in dock.js.
 */
export function useDockRoom(dockRef, dock) {
  const [over, setOver] = useState(false)
  const key = JSON.stringify(dock)

  useLayoutEffect(() => {
    const el = dockRef.current
    if (!el) return undefined
    const check = () => setOver(el.scrollWidth > el.clientWidth + 1)
    check()
    if (typeof ResizeObserver === 'undefined') return undefined
    // The row for the window, and each widget for a width dragged.
    const watch = new ResizeObserver(check)
    watch.observe(el)
    for (const c of el.children) watch.observe(c)
    return () => watch.disconnect()
  }, [dockRef, key])

  const roomFor = useCallback((id) => {
    const el = dockRef.current
    if (!el) return true
    return fits(dock, id, el.clientWidth, restingGap(el))
    // `key` stands for the dock: the array is a new one on every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dockRef, key])

  return { over, roomFor }
}

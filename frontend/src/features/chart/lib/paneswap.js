import { useCallback, useEffect, useRef, useState } from 'react'

// Two charts traded by carrying one by its bar onto the other's.
//
// Press a chart's own bar, the strip with its market and its price, not the
// chart widget's tab above all of them, and move: the chart is lifted, the
// bar under the pointer is marked, and letting go there puts the two charts
// in each other's places. Let go anywhere else, or press Escape, and nothing
// moves. A press on one of the bar's controls is the control's, and a press
// that does not travel a few pixels is a press, so the bar's buttons and the
// market picker work as they did.
//
// A mouse or a pen only. A finger on a chart's bar is how a phone's single
// chart is scrolled, and a phone has one chart to a screen anyway.

// How far the pointer moves before a press is a carry.
const SLOP = 4

// What a press on the bar is left to: its buttons, the market picker, the
// funding figures and anything else that answers a press of its own.
const CONTROLS = 'button, a, input, select, textarea, [role="button"], [role="menu"], [role="dialog"], [data-no-carry]'

/** The chart whose bar is under a point, by its id, or null. */
export function headAt(doc, x, y) {
  const el = doc.elementFromPoint?.(x, y)
  return el?.closest?.('[data-pane-head]')?.getAttribute('data-pane-head') || null
}

/**
 * The gesture. `onSwap(from, to)` is called with two pane ids, once, on
 * letting go over another chart's bar. Returns `carry`, null or
 * `{ from, over }`, which is what the panes are drawn from, and
 * `press(id)`, the pointerdown handler for the bar of pane `id`.
 */
export function usePaneSwap({ enabled, onSwap }) {
  const [carry, setCarry] = useState(null)
  const g = useRef(null)
  const swapRef = useRef(onSwap)
  useEffect(() => {
    swapRef.current = onSwap
  })

  const end = useCallback((commit) => {
    const cur = g.current
    if (!cur) return
    g.current = null
    cur.off.forEach((f) => f())
    setCarry(null)
    if (commit && cur.live && cur.over && cur.over !== cur.from) swapRef.current?.(cur.from, cur.over)
  }, [])

  // A layout that can no longer swap, one chart or one alone on the screen,
  // drops what it was carrying; so does leaving the page.
  useEffect(() => {
    if (!enabled) end(false)
  }, [enabled, end])
  useEffect(() => () => end(false), [end])

  const press = (id) => (e) => {
    if (!enabled || g.current || e.pointerType === 'touch' || e.button !== 0) return
    if (e.target.closest?.(CONTROLS)) return
    const cur = { from: id, over: null, x0: e.clientX, y0: e.clientY, live: false, off: [] }
    g.current = cur
    const listen = (type, fn) => {
      window.addEventListener(type, fn)
      cur.off.push(() => window.removeEventListener(type, fn))
    }
    listen('pointermove', (ev) => {
      if (!cur.live) {
        if (Math.hypot(ev.clientX - cur.x0, ev.clientY - cur.y0) <= SLOP) return
        cur.live = true
      }
      const at = headAt(document, ev.clientX, ev.clientY)
      cur.over = at && at !== cur.from ? at : null
      setCarry((c) => (c && c.over === cur.over ? c : { from: cur.from, over: cur.over }))
    })
    listen('pointerup', () => end(true))
    listen('pointercancel', () => end(false))
    listen('keydown', (ev) => {
      if (ev.key === 'Escape') end(false)
    })
    // Not prevented: the same press is the mouse press that points the
    // ticket at this chart. The bar's text is kept from being selected by
    // the stylesheet instead, see .pane-head.can-carry.
  }

  return { carry, press }
}

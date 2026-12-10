import { useCallback, useEffect, useRef, useState } from 'react'

// A list put in a different order by carrying one of its rows.
//
// Press a row and move, and it lifts off the list and follows the pointer; the
// rows it passes step aside to show where it will land, and letting go puts it
// there. Escape, or the browser taking the gesture back, drops it where it
// started.
//
// A mouse carries the row as soon as it has moved a few pixels. A finger has to
// hold first: on a phone the same press and move is how the list is scrolled,
// and a list that grabbed a row every time you tried to scroll it could not be
// scrolled at all. Held still for HOLD_MS, the press becomes a carry; moved
// before then, it was a scroll and is left to the browser.
//
// The rows are found by `data-reorder-row` under the list element, and measured
// once, when the carry starts. The list's own scroll is folded into the offset,
// so a list that scrolls under a held row (see EDGE) keeps the row under the
// finger.

const HOLD_MS = 300
// How far a mouse moves before a press is a carry, and how far a finger may
// drift while holding before the hold is read as the start of a scroll.
const SLOP = 4
const TOUCH_SLOP = 8
// Held this close to the list's top or bottom edge, the list scrolls, faster
// the closer the pointer is: how a row gets from fifteenth to second on a list
// that shows ten.
const EDGE = 36
const MAX_STEP = 14

/** `list` with the item at `from` taken out and put back in at `to`. */
export function moveItem(list, from, to) {
  if (from === to || from < 0 || from >= list.length) return list
  const next = list.slice()
  const [item] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item)
  return next
}

/**
 * Where the carried row would land.
 *
 * `slots` are the rows as measured when the carry started, `top` and `height`
 * each; `dy` is how far the carried one has moved since. It takes the place of
 * whichever row its middle is over, so half a row of travel is enough to swap
 * with a neighbour.
 */
export function dropIndex(slots, from, dy) {
  const s = slots[from]
  if (!s) return from
  const mid = s.top + s.height / 2 + dy
  let at = 0
  slots.forEach((o, j) => {
    if (j < from && mid >= o.top + o.height) at++
    else if (j > from && mid > o.top) at++
  })
  return at
}

/** How far row `i` steps aside while row `from`, `height` tall, hovers at `over`. */
export function shiftOf(i, from, over, height) {
  if (i === from || over == null) return 0
  if (from < over && i > from && i <= over) return -height
  if (over < from && i >= over && i < from) return height
  return 0
}

/**
 * The gesture.
 *
 * `listRef` is the scrolling element holding the rows; `onMove(from, to)` is
 * called once, on letting go somewhere new. Returns `drag`, null or
 * `{ from, over, dy, height }`, which is what the rows are drawn from, and
 * `press(i)`, the pointerdown handler for row `i`.
 */
export function useReorder({ listRef, enabled, onMove }) {
  const [drag, setDrag] = useState(null)
  const g = useRef(null)
  const moveRef = useRef(onMove)
  useEffect(() => {
    moveRef.current = onMove
  })

  const end = useCallback((commit) => {
    const cur = g.current
    if (!cur) return
    g.current = null
    clearTimeout(cur.timer)
    cancelAnimationFrame(cur.frame)
    cur.off.forEach((f) => f())
    setDrag(null)
    if (commit && cur.live && cur.over !== cur.from) moveRef.current?.(cur.from, cur.over)
  }, [])

  // Out of edit mode, or gone from the page, mid carry: nothing is moved.
  useEffect(() => {
    if (!enabled) end(false)
  }, [enabled, end])
  useEffect(() => () => end(false), [end])

  const press = (i) => (e) => {
    if (!enabled || g.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    if (e.target.closest?.('[data-no-carry]')) return
    const list = listRef.current
    if (!list) return
    const cur = {
      from: i, over: i, x0: e.clientX, y0: e.clientY, y: e.clientY,
      touch: e.pointerType === 'touch', live: false, timer: 0, frame: 0,
      slots: null, scroll0: 0, off: [],
    }
    g.current = cur

    const listen = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts)
      cur.off.push(() => target.removeEventListener(type, fn, opts))
    }

    const place = () => {
      const s = cur.slots[cur.from]
      const last = cur.slots[cur.slots.length - 1]
      // Kept inside the list: carried past either end it would only be
      // landing at that end anyway, and drawn there it would be over the
      // column headings or under the bottom of the panel.
      const lo = cur.slots[0].top - s.top
      const hi = last.top + last.height - s.top - s.height
      const raw = cur.y - cur.y0 + (list.scrollTop - cur.scroll0)
      const dy = Math.max(lo, Math.min(hi, raw))
      cur.over = dropIndex(cur.slots, cur.from, dy)
      setDrag({ from: cur.from, over: cur.over, dy, height: s.height })
    }

    const scroll = () => {
      if (g.current !== cur) return
      const r = list.getBoundingClientRect()
      let step = 0
      if (cur.y < r.top + EDGE) step = -Math.ceil(((r.top + EDGE - cur.y) / EDGE) * MAX_STEP)
      else if (cur.y > r.bottom - EDGE) step = Math.ceil(((cur.y - (r.bottom - EDGE)) / EDGE) * MAX_STEP)
      if (step) {
        const before = list.scrollTop
        list.scrollTop = before + Math.sign(step) * Math.min(MAX_STEP, Math.abs(step))
        if (list.scrollTop !== before) place()
      }
      cur.frame = requestAnimationFrame(scroll)
    }

    const lift = () => {
      const rows = list.querySelectorAll('[data-reorder-row]')
      if (!rows[cur.from]) return end(false)
      const top = list.getBoundingClientRect().top
      cur.slots = Array.from(rows, (el) => {
        const r = el.getBoundingClientRect()
        return { top: r.top - top + list.scrollTop, height: r.height }
      })
      cur.scroll0 = list.scrollTop
      cur.live = true
      // A tick under the finger, where the phone has one, to say the hold
      // took: the row lifting is under the thumb and cannot be seen.
      if (cur.touch) navigator.vibrate?.(8)
      place()
      cur.frame = requestAnimationFrame(scroll)
    }

    listen(window, 'pointermove', (ev) => {
      cur.y = ev.clientY
      if (cur.live) {
        place()
        return
      }
      const d = Math.hypot(ev.clientX - cur.x0, ev.clientY - cur.y0)
      if (cur.touch) {
        if (d > TOUCH_SLOP) end(false)
      } else if (d > SLOP) {
        lift()
      }
    })
    listen(window, 'pointerup', () => end(true))
    listen(window, 'pointercancel', () => end(false))
    listen(window, 'keydown', (ev) => {
      if (ev.key === 'Escape' && cur.live) end(false)
    })
    // Once a finger is carrying a row, its moves are the carry and not a
    // scroll. Has to be a non-passive touch listener: touch-action is read when
    // the press starts, and at that point it was still a scroll.
    listen(window, 'touchmove', (ev) => {
      if (cur.live && ev.cancelable) ev.preventDefault()
    }, { passive: false })
    // Text selected by a held finger, or the long press menu, over a row being
    // carried.
    listen(window, 'contextmenu', (ev) => {
      if (cur.touch) ev.preventDefault()
    })

    if (cur.touch) cur.timer = setTimeout(lift, HOLD_MS)
  }

  return { drag, press }
}

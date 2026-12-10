// A finger on the chart, said in the mouse's words.
//
// Everything the chart does with a hand is written against the mouse: a press
// pans or takes hold of a line, a release lets go, a right click opens the menu
// or sends a staged plan, a double click retypes a level, the wheel zooms. All of
// it is careful about what a press may and may not trade, and none of that care
// should be written twice. So a touch does not get handlers of its own. It is
// translated into the mouse events the canvas already listens for and dispatched
// on the canvas, and the chart cannot tell the difference: the order logic a
// phone runs is the desk's, line for line.
//
// The gestures:
//
//   tap            a click: press and release where the finger was
//   drag           the press is sent once the finger has moved, from where it
//                  started, then the moves, then the release: a pan, or a line
//                  carried, exactly as a mouse would
//   long press     a right click where the finger is, which opens the menu with
//                  Limit Long and Short at that price, or sends what is staged,
//                  the same as right click does on the desk
//   double tap     a double click
//   two fingers    a wheel tick each time the spread changes by a step, so the
//                  zoom is the wheel's zoom, anchored where the wheel anchors it
//
// The press is held back until the gesture is known. A press that went out on
// touch would be followed, half a second later, by the right click of a long
// press, and a press and a release at the same spot are a click, which on a
// staged plan is not nothing. Holding it back costs the first few pixels of a
// drag and buys a long press that is only ever a long press.
//
// Attached only on a phone. A touchscreen laptop at desk width keeps the
// browser's own translation, which is what it has always had.

import { useEffect } from 'react'

/** How long a still finger waits before it is a right click. */
export const LONG_PRESS_MS = 450
/** How far a finger may wander and still be a tap or a long press. */
export const SLOP_PX = 8
/** Two taps this close together, in time and space, are a double click. */
const DOUBLE_MS = 300
/** How much the spread of two fingers has to change to be one wheel tick. */
const PINCH_STEP = 1.12

function mouse(el, type, at, extra = {}) {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: at.x,
    clientY: at.y,
    button: type === 'contextmenu' ? 2 : 0,
    buttons: extra.buttons ?? 0,
    detail: extra.detail ?? 1,
  })
  el.dispatchEvent(ev)
}

function wheel(el, at, deltaY) {
  el.dispatchEvent(new WheelEvent('wheel', {
    bubbles: true, cancelable: true,
    clientX: at.x, clientY: at.y, deltaY, deltaMode: 0,
  }))
}

const point = (t) => ({ x: t.clientX, y: t.clientY })
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * Translate touches on `ref`'s element into the mouse events it listens for.
 * Does nothing unless `enabled`.
 */
export function useTouchChart(ref, enabled) {
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el) return undefined

    // What the one finger on the chart is doing: 'wait' until it is known,
    // then 'drag' or 'held'. Null with no finger down.
    let g = null
    let lastTap = null
    let pinch = null

    const clearTimer = () => { if (g?.timer) clearTimeout(g.timer); if (g) g.timer = 0 }

    const onStart = (e) => {
      e.preventDefault()
      if (e.touches.length >= 2) {
        // A second finger ends whatever the first one was doing. A drag that was
        // under way is let go where it is, the way a pan stops at the edge.
        if (g?.mode === 'drag') mouse(el, 'mouseup', g.at)
        clearTimer()
        g = null
        const a = point(e.touches[0])
        const b = point(e.touches[1])
        pinch = { spread: dist(a, b) || 1, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
        return
      }
      const at = point(e.touches[0])
      g = { mode: 'wait', from: at, at, timer: 0 }
      // The crosshair goes where the finger is, as it would under a mouse.
      mouse(el, 'mousemove', at)
      g.timer = setTimeout(() => {
        if (!g || g.mode !== 'wait') return
        g.mode = 'held'
        g.timer = 0
        mouse(el, 'contextmenu', g.at)
      }, LONG_PRESS_MS)
    }

    const onMove = (e) => {
      e.preventDefault()
      if (pinch && e.touches.length >= 2) {
        const a = point(e.touches[0])
        const b = point(e.touches[1])
        const spread = dist(a, b) || 1
        const ratio = spread / pinch.spread
        // Fingers apart is zooming in, which on the wheel is scrolling up.
        if (ratio >= PINCH_STEP) { wheel(el, pinch.at, -100); pinch.spread = spread }
        else if (ratio <= 1 / PINCH_STEP) { wheel(el, pinch.at, 100); pinch.spread = spread }
        return
      }
      if (!g || g.mode === 'held') return
      const at = point(e.touches[0])
      g.at = at
      if (g.mode === 'wait') {
        if (dist(at, g.from) < SLOP_PX) { mouse(el, 'mousemove', at); return }
        clearTimer()
        g.mode = 'drag'
        mouse(el, 'mousedown', g.from, { buttons: 1 })
      }
      mouse(el, 'mousemove', at, { buttons: 1 })
    }

    const onEnd = (e) => {
      e.preventDefault()
      if (pinch) {
        if (e.touches.length < 2) pinch = null
        return
      }
      if (!g) return
      clearTimer()
      const { mode, at, from } = g
      g = null
      if (mode === 'drag') {
        mouse(el, 'mouseup', at)
      } else if (mode === 'wait') {
        mouse(el, 'mousedown', from, { buttons: 1 })
        mouse(el, 'mouseup', from)
        mouse(el, 'click', from)
        const now = Date.now()
        if (lastTap && now - lastTap.t < DOUBLE_MS && dist(lastTap.at, from) < SLOP_PX * 3) {
          mouse(el, 'dblclick', from, { detail: 2 })
          lastTap = null
        } else {
          lastTap = { t: now, at: from }
        }
      }
      // A finger that lifts leaves nothing behind it to hover with, so the
      // crosshair and any open pill go with it. React hears mouseleave as a
      // mouseout to something outside the canvas.
      el.dispatchEvent(new MouseEvent('mouseout', {
        bubbles: true, cancelable: true,
        clientX: at.x, clientY: at.y, relatedTarget: document.body,
      }))
    }

    const onCancel = (e) => {
      // The browser took the touch back. Whatever was carried is let go where
      // it is rather than left stuck to a finger that is not there.
      if (g?.mode === 'drag') mouse(el, 'mouseup', g.at)
      clearTimer()
      g = null
      pinch = null
      if (e.cancelable) e.preventDefault()
    }

    const opts = { passive: false }
    el.addEventListener('touchstart', onStart, opts)
    el.addEventListener('touchmove', onMove, opts)
    el.addEventListener('touchend', onEnd, opts)
    el.addEventListener('touchcancel', onCancel, opts)
    el.style.touchAction = 'none'
    return () => {
      clearTimer()
      el.removeEventListener('touchstart', onStart, opts)
      el.removeEventListener('touchmove', onMove, opts)
      el.removeEventListener('touchend', onEnd, opts)
      el.removeEventListener('touchcancel', onCancel, opts)
      el.style.touchAction = ''
    }
  }, [ref, enabled])
}

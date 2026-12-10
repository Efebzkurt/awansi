import { useLayoutEffect, useRef, useState } from 'react'
import { useClickOutside, useEscape } from '../lib/dismiss.js'
import { belowOrAbove, besideBox, fit } from '../lib/place.js'

/**
 * A panel hung off the button that opened it, fixed to the window.
 *
 * Fixed and placed by measurement rather than laid out, because the buttons it
 * hangs off sit in places a laid-out panel cannot leave: the drawing rail is
 * as tall as the terminal rather than the window, so a panel at its foot
 * opened below the fold, and a widget's tab is inside a frame that clips.
 *
 * `side` is where it opens: `right` beside the button, pushed up only as far
 * as it must be to fit, or `below` it, its right edge under the button's.
 * Either way it is kept on screen, see shared/lib/place.js.
 *
 * A press anywhere but the panel and the button closes it, and so does
 * Escape. The button is excluded so its own click is what toggles it, rather
 * than the panel closing on the press and opening again on the click.
 */
export default function FloatPanel({
  anchorRef, side = 'right', onClose, className = '', label, children,
}) {
  const ref = useRef(null)
  const [at, setAt] = useState(null)

  useLayoutEffect(() => {
    const place = () => {
      const btn = anchorRef.current
      if (!btn) return
      const b = btn.getBoundingClientRect()
      const box = ref.current?.getBoundingClientRect()
      const h = box?.height || 240
      const w = box?.width || 232
      const below = side === 'below'
      const top = below
        ? belowOrAbove(b.top, b.bottom, h, window.innerHeight)
        : fit(b.top, h, window.innerHeight)
      const left = below
        ? fit(b.right - w, w, window.innerWidth)
        : besideBox(b.left, b.right, w, window.innerWidth, 6)
      // Only when it moves: this runs from a size observer, and setting the
      // same place again would be a render that changes the size it watches.
      setAt((cur) => (cur && cur.top === top && cur.left === left ? cur : { top, left }))
    }
    place()
    window.addEventListener('resize', place)
    // Opening a colour grid inside makes the panel taller, and a panel placed
    // once is then a panel hanging off the bottom of the screen.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (ro && ref.current) ro.observe(ref.current)
    return () => {
      window.removeEventListener('resize', place)
      ro?.disconnect()
    }
  }, [anchorRef, side])

  useClickOutside([ref, anchorRef], onClose || NOOP, !!onClose)
  useEscape(onClose || NOOP, !!onClose)

  return (
    <div
      ref={ref}
      className={['float-panel pop-surface', className].filter(Boolean).join(' ')}
      role="dialog"
      aria-label={label}
      /* Hidden until it has been measured, so it does not flash at the
         stylesheet's corner on its way to the button. */
      style={at ? { top: at.top, left: at.left } : { visibility: 'hidden' }}
    >
      {children}
    </div>
  )
}

function NOOP() {}

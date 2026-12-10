import { useEffect, useState } from 'react'

// Where a dialog or popover put outside its own layout is mounted.
//
// The body, except while something is full screen. The browser then draws the
// full screen element and nothing else, so a panel on the body is there and
// cannot be seen: the drawing settings opened from a full screen chart only
// appeared once full screen was left. Inside that element it is drawn over it,
// as on the page.
//
// The whole page full screen is the body's as well: the page's own element is
// what the browser was handed there, and a panel put on it, outside the body,
// would lose the body's font and colours.
export function overlayRoot() {
  if (typeof document === 'undefined') return null
  const full = document.fullscreenElement
  return full && full !== document.documentElement ? full : document.body
}

/**
 * overlayRoot, kept current for something that stays mounted.
 *
 * A dialog asks once, as it opens, and full screen cannot start or end under
 * it without a click outside that closes it. Something that is always there,
 * the toasts, has to move when full screen does, or a message that arrives
 * while a widget fills the screen is drawn on a page nobody can see.
 */
export function useOverlayRoot() {
  const [root, setRoot] = useState(overlayRoot)
  useEffect(() => {
    const sync = () => setRoot(overlayRoot())
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  return root
}

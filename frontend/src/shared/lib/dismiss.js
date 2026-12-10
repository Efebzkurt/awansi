import { useEffect } from 'react'

/**
 * Escape closes this.
 *
 * Written out by hand in nine dialogs, popovers and rails before it lived here:
 * the same effect, the same document listener, the same cleanup. What it is
 * worth is not the lines, it is that "Escape closes this" now reads as one
 * statement rather than as five lines somebody has to read to find out that is
 * all they do.
 *
 * On the document rather than the window, and without the typingInAField guard
 * above, because both are what the nine did. Escape inside a text field should
 * still close the dialog around it, which is the one key where that is true.
 *
 * `enabled` is how a closed dialog stops listening. Passing the open flag is
 * cheaper than mounting and unmounting, and it is what every caller already did
 * with an early return.
 */
export function useEscape(onEscape, enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined
    const onKey = (e) => {
      // Claimed, so a full screen widget does not also leave full screen on
      // the press that closed this. See useFullscreen.
      if (e.key === 'Escape') { e.preventDefault(); onEscape() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [enabled, onEscape])
}

/**
 * A click anywhere else closes this.
 *
 * The listener is on the document because the click that should dismiss a menu
 * is by definition one the menu never sees. mousedown rather than click, so the
 * menu is gone before whatever was underneath it receives the press, with
 * click, dismissing a menu and pressing the button behind it are two separate
 * gestures.
 *
 * `ref` is the element that counts as inside. A press on it, or on anything it
 * contains, is not an outside click. It may be a list of refs, for a panel
 * that is not inside the button that opened it: a press on either is inside.
 */
export function useClickOutside(ref, onOutside, enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined
    const onDown = (e) => {
      const inside = (Array.isArray(ref) ? ref : [ref]).map((r) => r.current).filter(Boolean)
      if (inside.length && !inside.some((el) => el.contains(e.target))) onOutside()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [enabled, ref, onOutside])
}

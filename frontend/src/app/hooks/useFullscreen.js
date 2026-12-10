import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * One widget on the whole screen, and which.
 *
 * Every widget's tab has a full screen button, and what the browser is handed
 * is that widget's own box, or the `host` it is given instead. The chart's is
 * the whole row, shown with only the chart and the ticket in it (see App and
 * dock.css): the size you go to full screen for is the size you want to draw
 * and trade at. The panes have no button of their own any more; the widget's
 * tab is the one place it lives.
 *
 * Kept in step with the browser rather than assumed: Escape and F11 leave
 * fullscreen without going near a button, and a flag that missed those would
 * leave the icon lying about the state.
 *
 * Escape is the page's while a widget fills the screen. The browser takes it
 * for itself otherwise, so on a full screen chart with an order staged the
 * first press left full screen and only the second threw the order away: the
 * wrong way round for somebody whose hands are on the order. So the key is
 * locked to the page (the Keyboard Lock API, where the browser has it; holding
 * Escape still leaves), and a press goes to whatever owns it first. A handler
 * that put something away claims the press with preventDefault, and only a
 * press nobody claimed leaves full screen.
 *
 * `frameRef(id)` goes on each widget's frame.
 */
export function useFullscreen() {
  const frames = useRef({})
  const setters = useRef({})
  // The id of the widget filling the screen, or null.
  const [full, setFull] = useState(null)
  // The box the browser was handed, which is not always the widget's frame.
  const fullEl = useRef(null)

  useEffect(() => {
    const sync = () => {
      const el = fullEl.current
      if (!el || document.fullscreenElement !== el) {
        fullEl.current = null
        setFull(null)
      }
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  // The second Escape, the one nothing else wanted.
  useEffect(() => {
    if (!full) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      // Asked once every listener has had the press, whichever order they
      // were added in.
      setTimeout(() => {
        if (e.defaultPrevented || !document.fullscreenElement) return
        Promise.resolve(document.exitFullscreen?.()).catch(() => {})
      }, 0)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])

  // One callback per widget, kept, so a frame is not handed a new ref on every
  // render (which would detach and reattach it each time).
  const frameRef = useCallback((id) => {
    if (!setters.current[id]) setters.current[id] = (el) => { frames.current[id] = el }
    return setters.current[id]
  }, [])

  const toggleWidget = useCallback((id, host = null) => {
    // The whole page on the screen is not a widget filling it: from there a
    // widget's button takes that widget full screen, over the page.
    const shown = document.fullscreenElement
    if (shown && shown !== document.documentElement) {
      document.exitFullscreen()
      setFull(null)
      return
    }
    // Marked only once the browser has granted it. Wrapped in a resolve
    // because the older shape of this call returns nothing at all.
    const el = host || frames.current[id]
    if (!el?.requestFullscreen) return
    Promise.resolve(el.requestFullscreen()).then(() => {
      fullEl.current = el
      setFull(id)
      lockEscape()
    }).catch(() => {})
  }, [])

  return { full, frameRef, toggleWidget }
}

/**
 * The whole terminal on the whole screen, what F11 does, from a button.
 *
 * The page's own element is what the browser is handed, so the header and
 * every widget come with it. Read back from the browser rather than kept, as
 * the widgets' is: Escape leaves without the button hearing of it. F11's own
 * full screen is the browser's and not the page's, and does not show here.
 */
export function usePageFullscreen() {
  const [on, setOn] = useState(isPageFull)
  useEffect(() => {
    const sync = () => setOn(isPageFull())
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const toggle = useCallback(() => {
    if (document.fullscreenElement) {
      Promise.resolve(document.exitFullscreen?.()).catch(() => {})
      return
    }
    const el = document.documentElement
    if (!el?.requestFullscreen) return
    Promise.resolve(el.requestFullscreen()).catch(() => {})
  }, [])
  return { on, toggle, can: typeof document !== 'undefined' && !!document.fullscreenEnabled }
}

const isPageFull = () => (
  typeof document !== 'undefined' && document.fullscreenElement === document.documentElement
)

// Escape to the page for as long as full screen lasts. The browser lets the
// lock go by itself when full screen ends. Where there is no Keyboard Lock
// (Firefox, Safari) the browser keeps Escape and the order is the old one.
function lockEscape() {
  try {
    Promise.resolve(navigator.keyboard?.lock?.(['Escape'])).catch(() => {})
  } catch {
    // Not offered here: the browser keeps the key.
  }
}

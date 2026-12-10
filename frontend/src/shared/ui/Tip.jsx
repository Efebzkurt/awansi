import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

// The rail's own tooltips.
//
// The rail is 34px wide and its buttons are drawn shapes with no labels, so the hover
// text is not decoration, it is the only place "ray" and "trend line" are ever
// written down. The browser's own tooltip was doing that job badly: it arrives after a
// second or so of stillness, it renders in the operating system's colours rather than
// the terminal's, it puts the keyboard shortcut in the same grey prose as the label,
// and it appears under the pointer, which is on top of the button it is describing.
//
// This is the same text, hinged off the right edge of the button, in the panel shades
// everything else here uses, with the shortcut as a key cap rather than a word in
// brackets.
//
// Positioned `fixed` from the button's own rect rather than absolutely inside the
// rail: `.draw-rail` scrolls, and anything absolutely placed inside it is clipped at
// the rail's 34px the moment it points outward.

// Long enough that running the pointer down the rail on the way somewhere else does
// not light up eight of them, short enough that pausing on a button feels answered.
const DELAY = 340

// How close to the window's edge a tip may come.
const EDGE = 8

/**
 * Hover state for one group of tips, and the props that drive it.
 *
 * @returns {[object|null, (label: string, key?: string|null) => object]} the tip to
 * render, and a function returning the handlers a target spreads onto itself.
 */
export function useTips() {
  const [tip, setTip] = useState(null)
  const timer = useRef(0)
  // The element the open tip belongs to, so it can be watched. See below.
  const target = useRef(null)
  // The delay is per-visit to the rail, not per-button. Once one tip is up you are
  // reading them, and making each next one wait again turns a scan of the rail into
  // a series of pauses.
  const open = useRef(false)

  const hide = useCallback(() => {
    clearTimeout(timer.current)
    open.current = false
    target.current = null
    setTip(null)
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])

  // A tip whose button has gone away goes away with it.
  //
  // Every other way out of a tip is an event on the target, the pointer
  // leaving it, a click, a blur, and a target that is removed from the page
  // sends none of them. The tip then has nothing left to describe and no way to
  // learn that: it sits over the chart until something else happens to open
  // one. Seen in production on the position controls, where the gesture the tip
  // describes is the gesture that removes the thing it is attached to, so the
  // tip is guaranteed to outlive its button: "discard this position" left
  // hanging over a chart with no position on it.
  //
  // Watched rather than subscribed to, because React unmounts the node without
  // telling this hook, and a MutationObserver over a whole subtree costs more
  // than reading one boolean four times a second while a tip happens to be up.
  useEffect(() => {
    if (!tip) return undefined
    const t = setInterval(() => {
      if (target.current && !target.current.isConnected) hide()
    }, 250)
    return () => clearInterval(t)
  }, [tip, hide])

  /**
   * @param {string} label
   * @param {string|null} key the shortcut, drawn as a key cap
   * @param {'side'|'below'} place which way the tip hangs off its button.
   *
   * 'side' is the rail's placement and the default: the rail is a column, so a
   * tip beside a button covers nothing. A row of buttons is the other case,
   * the timeframes, where a tip off the right edge lands squarely on the next
   * two timeframes, which are exactly what somebody reading the labels is about
   * to compare it against. Those open downward, into the chart, where there is
   * nothing to cover.
   */
  const tipFor = useCallback((label, key = null, place = 'side') => {
    const show = (el, now) => {
      target.current = el
      const r = el.getBoundingClientRect()
      // Both edges, because a tip on a button over at the right of the header
      // has to open leftward instead. The rail never needed that: it is the
      // left edge of the window and everything it describes points inward.
      const at = {
        label, key, below: place === 'below',
        x: r.right, left: r.left, y: r.top + r.height / 2,
        // Where a downward tip hangs from: the middle of the button, and its
        // underside.
        cx: r.left + r.width / 2, bottom: r.bottom,
      }
      clearTimeout(timer.current)
      if (now || open.current) {
        open.current = true
        setTip(at)
      } else {
        timer.current = setTimeout(() => { open.current = true; setTip(at) }, DELAY)
      }
    }
    return {
      onMouseEnter: (e) => show(e.currentTarget, false),
      onMouseLeave: hide,
      // A tip that outlived the click would sit over the panel the click just opened.
      onMouseDown: hide,
      // Tabbing to a button gets the label at once, there is no pointer resting on
      // it to make a delay mean anything. `:focus-visible` keeps the click that just
      // focused a button from putting the tip straight back up.
      onFocus: (e) => { if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, true) },
      onBlur: hide,
    }
  }, [hide])

  return [tip, tipFor]
}

/** The tip itself. Render one per group; `tip` is what `useTips` handed back. */
export function Tip({ tip }) {
  const ref = useRef(null)
  // Which side of the button it hangs off, and how tall it came out. Both
  // decided after the first paint, because both depend on how this particular
  // sentence wrapped, and a tip that runs off the window is a tooltip nobody can
  // read.
  const [flip, setFlip] = useState(false)
  // Both, because a tip that hangs below its button is centred on it, and
  // centring needs the width the same way clamping to the window needs the
  // height.
  const [box, setBox] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    if (!tip || !ref.current) { setFlip(false); setBox({ w: 0, h: 0 }); return }
    const r = ref.current.getBoundingClientRect()
    setFlip(!tip.below
      && tip.x + 8 + r.width > window.innerWidth - 8
      && tip.left - 8 - r.width > 8)
    setBox({ w: r.width, h: r.height })
  }, [tip])

  if (!tip) return null
  // Kept off all four edges of the window, the whole box rather than its middle.
  //
  // This used to clamp the centre to 16px from the top, which is not the same
  // thing: the tip is drawn centred on the button, so a tip on a button in the
  // header sat half above its own centre line and the top of it went off the
  // screen. What has to stay on screen is the box, so the box is what is
  // measured and what is clamped, and the arithmetic is done here rather than
  // left to a CSS transform, because a translate has no idea where the window
  // ends.
  const { w, h } = box
  const top = h > 0
    ? Math.min(Math.max(tip.y - h / 2, EDGE), Math.max(EDGE, window.innerHeight - h - EDGE))
    : tip.y - 12

  // Under the button, centred on it, and then pushed back inside the window,
  // which moves the box and not the button, so the arrow is placed against the
  // button's own centre rather than at the middle of the box it is drawn on.
  // Before the first measurement there is no width to centre with, so the box
  // centres itself with a transform and the arrow sits in the middle of it,
  // which is where it belongs on a tip that has not been clamped yet.
  let style
  let arrow
  if (tip.below) {
    const left = w > 0
      ? Math.min(Math.max(tip.cx - w / 2, EDGE), Math.max(EDGE, window.innerWidth - w - EDGE))
      : tip.cx
    style = {
      left: `${left}px`,
      top: `${tip.bottom + 8}px`,
      transform: w > 0 ? 'none' : 'translateX(-50%)',
    }
    arrow = w > 0 ? `${tip.cx - left}px` : '50%'
  } else if (flip) {
    style = { left: `${tip.left - 8}px`, top: `${top}px`, transform: 'translateX(-100%)' }
  } else {
    style = { left: `${tip.x + 8}px`, top: `${top}px`, transform: 'none' }
  }
  return (
    <div
      className={`tip${tip.below ? ' tip-below' : ''}`}
      ref={ref}
      style={arrow ? { ...style, '--tip-arrow': arrow } : style}
      role="tooltip"
    >
      <span className="tip-label">{tip.label}</span>
      {tip.key ? (
        <span className="tip-keys">
          {tip.key.split('+').map((k) => <kbd key={k}>{k}</kbd>)}
        </span>
      ) : null}
    </div>
  )
}

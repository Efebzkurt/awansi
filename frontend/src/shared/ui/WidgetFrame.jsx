import { useLayoutEffect, useRef, useState } from 'react'
import IconButton from './IconButton.jsx'
import { Icon } from './Icons.jsx'

/**
 * One widget of the terminal: a tab across its top, and its body under it.
 *
 * The tab says what the widget is, carries the widget's own few controls, and
 * ends with the two every widget has: full screen, and close where the widget
 * may be closed and is not filling the screen. It is also the handle: pressing on it anywhere but a control
 * and dragging moves the widget along the row. Which is why the controls are
 * left alone here, a press on one of them is that control's.
 *
 * The width is the widget's own, dragged by the grip on the edge facing the
 * chart; the chart has no width, it takes what the others leave.
 *
 * `frameRef` is what full screen asks the browser for, the widget's own box.
 *
 * `brief` is a shorter name for a narrow widget, shown once the full one would
 * be cut off, so the tab reads "Funding & OI" rather than "Funding & op...".
 */
export default function WidgetFrame({
  id, title, actions, className = '', style,
  full = false, onFull, onClose, closeLabel,
  onGrab, width, grip, frameRef, tipFor, children, brief,
}) {
  const tight = useBrief(brief)
  const name = tight.on ? brief : title
  // Not while it fills the screen. There is no row to move it along, only the
  // screen it already fills, and a press on the tab carried it out of full
  // screen and across a dock nobody could see.
  const grabbable = !!onGrab && !full
  const onDown = (e) => {
    if (!grabbable || e.button !== 0) return
    // A control in the tab is pressed, not grabbed.
    if (e.target.closest?.('button, input, select, textarea, a, [role="listbox"]')) return
    // Nor is anything that opened from one. The theme panel, the layout menu
    // and the colour grids are drawn inside the tab, fixed over the page, so a
    // press on their ground, the colour square or the hue strip came up
    // through the tab and carried the chart off. A portal's press reaches
    // here through React without being in the tab at all.
    if (!e.currentTarget.contains(e.target)) return
    if (e.target.closest?.('[role="dialog"], [role="menu"], .pop-surface, .scrim')) return
    onGrab(e)
  }
  const classes = ['wf', className].filter(Boolean).join(' ')
  return (
    <section
      ref={frameRef}
      className={classes}
      data-widget={id}
      aria-label={title}
      style={width ? { ...style, width: `${width}px` } : style}
    >
      {grip && (
        <div
          className={`col-grip at-${grip.edge}`}
          // From the width drawn, which is under the one kept while the row
          // is short of room. See useColumnWidth.
          onMouseDown={(e) => grip.onGrip(e, e.currentTarget.parentElement?.getBoundingClientRect().width)}
          role="separator"
          aria-orientation="vertical"
        />
      )}
      <div className={`wf-tab${grabbable ? ' grabbable' : ''}`} onPointerDown={onDown}>
        <span className="wf-title" ref={tight.ref}>{name}</span>
        <div className="wf-actions">{actions}</div>
        {onFull && (
          <IconButton
            className="wf-btn"
            onClick={onFull}
            label={full ? `leave full screen` : `${title} full screen`}
            tip={full ? 'Exit full screen' : 'Full screen'}
            tipFor={tipFor}
            icon={<Icon id={full ? 'unfull' : 'full'} size={14} />}
          />
        )}
        {/* Not while the widget fills the screen. Closing it there would take
            the screen's whole content away from under the person looking at it,
            so the way out is to leave full screen first, then close. */}
        {onClose && !full && (
          <IconButton
            className="wf-btn"
            onClick={onClose}
            label={closeLabel || `close the ${title.toLowerCase()}`}
            tip="Close"
            tipFor={tipFor}
            icon={<Icon id="close" size={14} />}
          />
        )}
      </div>
      <div className="wf-body">{children}</div>
    </section>
  )
}

/**
 * Whether the short name is the one to show.
 *
 * The full name is shown until it overflows its room. At that moment the frame
 * is as many pixels too narrow as the name is cut by, which gives the width it
 * would need; the short name stays until the frame is that wide again. Done
 * from the frame's width rather than the name's, because once the short name
 * is up the full one is not on screen to be measured.
 */
function useBrief(brief) {
  const ref = useRef(null)
  const [on, setOn] = useState(false)
  const needs = useRef(0)

  useLayoutEffect(() => {
    const el = ref.current
    const frame = el?.closest('.wf')
    if (!brief || !el || !frame || typeof ResizeObserver === 'undefined') return undefined
    const check = () => {
      const w = frame.getBoundingClientRect().width
      if (on) {
        if (w >= needs.current) setOn(false)
      } else if (el.scrollWidth > el.clientWidth + 1) {
        needs.current = w + (el.scrollWidth - el.clientWidth)
        setOn(true)
      }
    }
    check()
    const watch = new ResizeObserver(check)
    watch.observe(frame)
    return () => watch.disconnect()
  }, [brief, on])

  return { ref, on: !!brief && on }
}

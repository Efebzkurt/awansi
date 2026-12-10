import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEscape } from '../../../shared/lib/dismiss.js'
import { belowOrAbove, fit } from '../../../shared/lib/place.js'
import { overlayRoot } from '../../../shared/lib/overlay.js'

// The history's start and end dates, each a button that opens a month to pick
// a day from.
//
// Picking the start moves straight on to the end, the way a range is chosen on
// any booking page: two presses and the popup is gone. Pressing the end alone
// changes only the end. A start picked after the end, or an end before the
// start, takes the other along with it rather than making a range that runs
// backwards, which the daemon would refuse.
//
// The popup is drawn into the page's body at a measured place rather than
// under the buttons. Under the chart the history is a short panel at the foot
// of the screen and a month hung below it would be cut off by the window, so
// it opens upward when there is no room below.

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December']

// The popup's size, for placing it before it has been drawn. Kept equal to
// .date-pop in history.css.
const POP_W = 300
const POP_H = 332

export const startOf = (ms) => {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
export const endOf = (ms) => {
  const d = new Date(ms)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

/** A day as the dates are written: 24-09-2026, day first. */
export function dayOf(ms) {
  const d = new Date(ms)
  const two = (n) => String(n).padStart(2, '0')
  return `${two(d.getDate())}-${two(d.getMonth() + 1)}-${d.getFullYear()}`
}

/** The six weeks a month is drawn in, Monday first, neighbours' days included. */
export function monthCells(year, month) {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - lead + i))
}

/**
 * The range a press on a day makes, as { from, to } in ms: the start of the
 * first day to the end of the last. The other end is kept unless the press
 * would put it on the wrong side, and then it moves to the same day.
 *
 * @param {'start'|'end'} edge which date is being picked
 * @param {Date|number} day the day pressed
 * @param {number} from the range's start now
 * @param {number} to the range's end now
 */
export function pickDay(edge, day, from, to) {
  if (edge === 'start') {
    const f = startOf(day)
    return { from: f, to: to >= f ? to : endOf(day) }
  }
  const t = endOf(day)
  return { from: from <= t ? from : startOf(day), to: t }
}

/**
 * The two dates and the month they open.
 *
 * `from` and `to` are what the rows are of; `onPick` is handed the new range.
 */
export default function DateRange({ from, to, onPick }) {
  const [edge, setEdge] = useState(null)
  const [view, setView] = useState({ y: 0, m: 0 })
  const [pos, setPos] = useState(null)
  // What has been picked while the popup is open. The range handed up comes
  // back down only once the history has asked for it, and the end being
  // picked should be drawn against the start just chosen, not the old one.
  const [draft, setDraft] = useState(null)
  const wrap = useRef(null)
  const pop = useRef(null)

  const close = useCallback(() => {
    setEdge(null)
    setDraft(null)
  }, [])
  useEscape(close, !!edge)

  // An outside press, a scroll or a resize puts it away: the popup is placed
  // once, against where the buttons were, and would be left behind.
  useEffect(() => {
    if (!edge) return undefined
    const onDown = (e) => {
      if (wrap.current?.contains(e.target) || pop.current?.contains(e.target)) return
      close()
    }
    const onMove = (e) => { if (!pop.current?.contains(e.target)) close() }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', close)
    }
  }, [edge, close])

  const open = (which) => {
    if (edge === which) { close(); return }
    const at = new Date(which === 'start' ? from : to)
    setView({ y: at.getFullYear(), m: at.getMonth() })
    const r = wrap.current.getBoundingClientRect()
    setPos({
      left: fit(r.left, POP_W, window.innerWidth),
      top: belowOrAbove(r.top, r.bottom, POP_H, window.innerHeight, 4),
    })
    setEdge(which)
  }

  const shown = draft || { from, to }
  const choose = (day) => {
    const next = pickDay(edge, day, shown.from, shown.to)
    onPick(next)
    if (edge === 'start') {
      setDraft(next)
      setEdge('end')
    } else {
      close()
    }
  }

  const step = (n) => setView(({ y, m }) => {
    const d = new Date(y, m + n, 1)
    return { y: d.getFullYear(), m: d.getMonth() }
  })

  const today = startOf(Date.now())
  const lo = startOf(shown.from)
  const hi = startOf(shown.to)
  const arrow = String.fromCharCode(0x2192)

  return (
    <span className="hist-dates" ref={wrap}>
      <button
        type="button"
        className={`hist-date ${edge === 'start' ? 'on' : ''}`}
        aria-label={`Start date, ${dayOf(shown.from)}`}
        aria-expanded={edge === 'start'}
        onClick={() => open('start')}
      >
        {dayOf(shown.from)}
      </button>
      <span className="hist-dates-arrow" aria-hidden="true">{arrow}</span>
      <button
        type="button"
        className={`hist-date ${edge === 'end' ? 'on' : ''}`}
        aria-label={`End date, ${dayOf(shown.to)}`}
        aria-expanded={edge === 'end'}
        onClick={() => open('end')}
      >
        {dayOf(shown.to)}
      </button>
      {edge && pos && createPortal(
        <div
          ref={pop}
          className="date-pop pop-surface"
          role="dialog"
          aria-label={edge === 'start' ? 'Pick the start date' : 'Pick the end date'}
          style={{ left: pos.left, top: pos.top }}
        >
          <div className="date-pop-head">
            <button type="button" className="date-pop-nav" aria-label="Previous month" onClick={() => step(-1)}>
              {String.fromCharCode(0x2039)}
            </button>
            <span className="date-pop-title">{MONTHS[view.m]} {view.y}</span>
            <button
              type="button"
              className="date-pop-nav"
              aria-label="Next month"
              disabled={new Date(view.y, view.m + 1, 1).getTime() > today}
              onClick={() => step(1)}
            >
              {String.fromCharCode(0x203A)}
            </button>
          </div>
          <div className="date-pop-hint">{edge === 'start' ? 'Start date' : 'End date'}</div>
          <div className="date-pop-grid">
            {WEEKDAYS.map((w) => <span key={w} className="date-pop-wd">{w}</span>)}
            {monthCells(view.y, view.m).map((d) => {
              const t = d.getTime()
              const out = d.getMonth() !== view.m
              const future = t > today
              const end = t === lo || t === hi
              const inside = t > lo && t < hi
              return (
                <button
                  key={t}
                  type="button"
                  className={`date-pop-day${out ? ' out' : ''}${end ? ' end' : ''}${inside ? ' in' : ''}${t === today ? ' today' : ''}`}
                  disabled={future}
                  aria-pressed={end}
                  aria-label={dayOf(t)}
                  onClick={() => choose(t)}
                >
                  {d.getDate()}
                </button>
              )
            })}
          </div>
        </div>,
        overlayRoot(),
      )}
    </span>
  )
}

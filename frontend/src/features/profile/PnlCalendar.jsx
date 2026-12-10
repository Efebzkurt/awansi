import { memo, useCallback, useMemo, useState } from 'react'
import { useIsPhone } from '../../shared/lib/phone.js'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import { compactUsd, signedUsd, toneOf } from './amounts.jsx'
import PeriodNav from '../../shared/ui/PeriodNav.jsx'
import Segmented from '../../shared/ui/Segmented.jsx'
import {
  addDays, dailyPnl, dayKey, monthDays, monthGrid, startOfDay, startOfWeek, total, weekDays,
} from './calendar.js'

const VIEWS = [
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
]

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// A day as its label writes it, 5 Nov 2026. One formatter for every square:
// toLocaleDateString builds a new one on each call, and the year view has
// five hundred squares.
const DAY_FMT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** What the period being shown is called, above the grid. */
function titleOf(view, anchor) {
  if (view === 'year') return String(anchor.getFullYear())
  if (view === 'month') return anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  const [a, b] = [startOfWeek(anchor), addDays(startOfWeek(anchor), 6)]
  const day = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return `${day(a)} - ${day(b)} ${b.getFullYear()}`
}

/** The anchor moved one period back or on. */
function step(view, anchor, n) {
  if (view === 'year') return new Date(anchor.getFullYear() + n, 0, 1)
  if (view === 'month') return new Date(anchor.getFullYear(), anchor.getMonth() + n, 1)
  return addDays(startOfWeek(anchor), 7 * n)
}

/** The days the period covers, for its total. */
function daysOf(view, anchor) {
  if (view === 'week') return weekDays(anchor)
  if (view === 'month') return monthDays(anchor)
  return Array.from({ length: 12 }, (_, m) => monthDays(new Date(anchor.getFullYear(), m, 1))).flat()
}

/**
 * One day: its date, and what the account made on it, on a wash of green or
 * red. A day with nothing on record is drawn empty rather than as a zero.
 *
 * A button: pressing it shows the positions closed that day in the history
 * under the calendar, and pressing it again goes back to the history's range. The
 * neighbouring months' days are only there to keep the weeks whole: drawn blank,
 * and not pressable.
 *
 * Memoised, and handed the day as a number rather than a Date, so a square
 * draws again only when something about it changed. Pointing along the year
 * view opens and closes a tip on every square passed, and redrawing all five
 * hundred for each was what made it stutter.
 *
 * `compact` writes the figure without its cents, for a phone's narrow squares.
 */
const Day = memo(function Day({ ms, v, out, future, small, compact, picked, onPick, tipFor }) {
  const day = new Date(ms)
  const tone = v == null ? 'none' : toneOf(v) === 'dim' ? 'zero' : toneOf(v)
  const label = `${DAY_FMT.format(day)}: ${v == null ? 'no record' : signedUsd(v)}`
  return (
    <button
      type="button"
      className={`cal-day ${tone} ${out ? 'out' : ''} ${future ? 'future' : ''} ${picked ? 'picked' : ''}`}
      aria-label={label}
      aria-pressed={picked}
      disabled={out}
      onClick={() => onPick(day)}
      {...(small ? tipFor?.(label) || {} : {})}
    >
      {!small && (
        <>
          <span className="cal-date">{day.getDate()}</span>
          {v != null && <span className="cal-v num">{compact ? compactUsd(v) : signedUsd(v)}</span>}
        </>
      )}
    </button>
  )
})

/**
 * The profile's P&L calendar: what the account made on each day, a week, a
 * month or a year at a time. Built on Hyperliquid's profit series, see
 * dailyPnl in calendar.js, so a position held across days is counted on the
 * days it moved rather than the day it closed.
 *
 * Its tips are its own. The page's are held at the top of the app, and a tip
 * opening there redrew the whole page, the chart and the position history
 * included, for every square the pointer crossed.
 */
export default function PnlCalendar({ port, selected = null, onSelect }) {
  const [view, setView] = useState('month')
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [tip, tipFor] = useTips()
  const phone = useIsPhone()
  const pnl = useMemo(() => dailyPnl(port), [port])
  const todayKey = dayKey(new Date())
  const pickedKey = selected ? dayKey(selected) : ''
  const days = daysOf(view, anchor)
  const sum = total(days, pnl)

  const onPick = useCallback(
    (d) => onSelect?.(dayKey(d) === pickedKey ? null : d),
    [onSelect, pickedKey],
  )

  // The squares, built once per change to what they show rather than once per
  // render: a tip opening redraws this component, and the grid under it has
  // not changed.
  const grid = useMemo(() => {
    const cell = (day, out = false, small = false) => (
      <Day
        key={dayKey(day)}
        ms={day.getTime()}
        v={out ? null : pnl.get(dayKey(day))}
        out={out}
        future={dayKey(day) > todayKey}
        small={small}
        compact={phone}
        picked={!out && dayKey(day) === pickedKey}
        onPick={onPick}
        tipFor={tipFor}
      />
    )
    if (view === 'year') {
      return (
        <div className="cal-year">
          {Array.from({ length: 12 }, (_, m) => {
            const first = new Date(anchor.getFullYear(), m, 1)
            const msum = total(monthDays(first), pnl)
            return (
              <div key={m} className="cal-mini">
                <div className="cal-mini-head">
                  <span>{first.toLocaleDateString('en-GB', { month: 'short' })}</span>
                  <span className={`num ${msum == null ? 'dim' : toneOf(msum)}`}>{msum == null ? '-' : signedUsd(msum)}</span>
                </div>
                <div className="cal-grid small">
                  {monthGrid(first).flat().map(({ day, out }) => cell(day, out, true))}
                </div>
              </div>
            )
          })}
        </div>
      )
    }
    return (
      <div className="cal-grid">
        {WEEKDAYS.map((d) => <span key={d} className="cal-wd dim">{d}</span>)}
        {view === 'week'
          ? weekDays(anchor).map((d) => cell(d))
          : monthGrid(anchor).flat().map(({ day, out }) => cell(day, out))}
      </div>
    )
  }, [view, anchor, pnl, todayKey, pickedKey, onPick, tipFor, phone])

  return (
    <section className="prof-card prof-cal" aria-labelledby="prof-cal-h">
      <header className="prof-card-head">
        <h2 id="prof-cal-h" className="prof-h">Calendar</h2>
        <Segmented options={VIEWS} value={view} onChange={setView} label="Calendar view" />
      </header>

      <PeriodNav title={titleOf(view, anchor)} onStep={(n) => setAnchor(step(view, anchor, n))}>
        {/* The period's total in the panel's own white: the days under it
            already carry the green and red. */}
        <span className={`cal-sum num ${sum == null ? 'dim' : ''}`}>{sum == null ? '-' : signedUsd(sum)}</span>
      </PeriodNav>

      {grid}
      <Tip tip={tip} />
    </section>
  )
}

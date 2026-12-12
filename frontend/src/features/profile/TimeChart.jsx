import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fmt } from '../../shared/lib/format.js'
import { useIsPhone } from '../../shared/lib/phone.js'
import { useEscape } from '../../shared/lib/dismiss.js'
import { niceTicks, timeTicks } from './axes.js'

// The plot's own coordinate box. Drawn into with preserveAspectRatio="none", so
// it stretches to whatever the card gives it, and the strokes keep their width
// with vector-effect rather than stretching along with it.
const W = 1000
const H = 300
// Room above and below the line, as a share of the range, so the highest and
// lowest readings do not sit on the card's edge.
const PAD = 0.12

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const HOUR = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short' })

/** A time-axis mark as its kind writes it; a midnight among hours by its date. */
function tickLabel(ms, kind) {
  if (kind === 'month') return MONTH.format(ms)
  if (kind === 'hour' && new Date(ms).getHours() !== 0) return HOUR.format(ms)
  return DAY.format(ms)
}

/** Dollars on the axis, signed, without the cents once a step is a whole dollar. */
function axisUsd(v, step) {
  const d = step >= 1 ? 0 : 2
  return v < 0 ? `-$${fmt(-v, d)}` : `$${fmt(v, d)}`
}

/**
 * A line over time with its axes: dollars up the right, and the hours, days or
 * months along the foot, as many as the width has room for, and a line across
 * the plot at each mark, so a move can be read against the day it happened on.
 *
 * `line` is [ms, value] pairs, oldest first. With `zero` the range always
 * holds zero, the zero line is drawn dashed and the wash under the line runs
 * to it: "above or below where I started" is the question a profit chart
 * answers.
 *
 * Pointing at it calls `onRead` with the reading nearest the pointer, and null
 * when the pointer leaves, so the figure above the chart can follow it rather
 * than a box over the plot covering the line being read. A finger reads it the
 * same way on a phone, and the reading stays when the finger lifts: there is
 * no pointer to leave.
 */
export default function TimeChart({ line, zero = false, onRead, label }) {
  const box = useRef(null)
  const [width, setWidth] = useState(0)
  const [at, setAt] = useState(null)
  const phone = useIsPhone()

  // The plot's width in pixels, which the time axis needs to know how many
  // marks it has room for. Measured again on every resize, full screen
  // included.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return undefined
    setWidth(el.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A new line starts unread. Not on the first: nothing has been read yet,
  // and an effect that lands after the first pointer move would wipe what
  // that move read, which a slow machine showed.
  const shownLine = useRef(line)
  useEffect(() => {
    if (shownLine.current === line) return
    shownLine.current = line
    setAt(null)
    onRead?.(null)
  }, [line]) // eslint-disable-line react-hooks/exhaustive-deps

  const a = line[0][0]
  const b = line[line.length - 1][0]
  const vs = line.map(([, v]) => v)
  let lo = zero ? Math.min(0, ...vs) : Math.min(...vs)
  let hi = zero ? Math.max(0, ...vs) : Math.max(...vs)
  if (hi === lo) {
    const k = Math.max(1, Math.abs(hi) * 0.01)
    hi += k
    lo -= k
  }
  const pad = (hi - lo) * PAD
  lo -= pad
  hi += pad
  const x = (ms) => (b === a ? 0 : ((ms - a) / (b - a)) * W)
  const y = (v) => H - ((v - lo) / (hi - lo)) * H
  const yTicks = niceTicks(lo, hi, 4)
  const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1
  const { kind, ticks } = timeTicks(a, b, width)

  const path = line.map(([ms, v], i) => `${i ? 'L' : 'M'}${x(ms).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const base = zero ? y(0) : H
  const area = `${path} L${x(b).toFixed(1)},${base.toFixed(1)} L${x(a).toFixed(1)},${base.toFixed(1)} Z`

  const read = (i) => { setAt(i); onRead?.(i == null ? null : line[i]) }
  const onMove = (e) => {
    const r = box.current?.getBoundingClientRect()
    if (!r || r.width === 0) return
    const ms = a + ((e.clientX - r.left) / r.width) * (b - a)
    // The reading nearest the pointer, not one invented between two.
    let best = 0
    for (let i = 1; i < line.length; i++) {
      if (Math.abs(line[i][0] - ms) < Math.abs(line[best][0] - ms)) best = i
    }
    if (best !== at) read(best)
  }
  const onTouch = phone ? (e) => { if (e.touches[0]) onMove(e.touches[0]) } : undefined
  const shown = at == null ? null : line[at]

  return (
    <div className="tc-chart">
      <div
        className="tc-plot"
        ref={box}
        onMouseMove={onMove}
        onMouseLeave={() => read(null)}
        onTouchStart={onTouch}
        onTouchMove={onTouch}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
          {ticks.map((ms) => (
            <line key={`x${ms}`} className="tc-grid" x1={x(ms)} x2={x(ms)} y1="0" y2={H} vectorEffect="non-scaling-stroke" />
          ))}
          {yTicks.map((v) => (
            <line key={`y${v}`} className="tc-grid" x1="0" x2={W} y1={y(v)} y2={y(v)} vectorEffect="non-scaling-stroke" />
          ))}
          <path className="pnl-area" d={area} />
          {zero && <line className="pnl-zero" x1="0" x2={W} y1={y(0)} y2={y(0)} vectorEffect="non-scaling-stroke" />}
          <path className="pnl-line" d={path} vectorEffect="non-scaling-stroke" />
          {shown && (
            <line className="pnl-cursor" x1={x(shown[0])} x2={x(shown[0])} y1="0" y2={H} vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {shown && (
          <i className="pnl-dot" style={{ left: `${(x(shown[0]) / W) * 100}%`, top: `${(y(shown[1]) / H) * 100}%` }} />
        )}
      </div>
      <div className="tc-y" aria-hidden="true">
        {yTicks.map((v) => (
          <span key={v} className="num" style={{ top: `${(y(v) / H) * 100}%` }}>{axisUsd(v, yStep)}</span>
        ))}
      </div>
      <div className="tc-x" aria-hidden="true">
        {ticks.map((ms) => (
          <span key={ms} style={{ left: `${(x(ms) / W) * 100}%` }}>{tickLabel(ms, kind)}</span>
        ))}
      </div>
    </div>
  )
}

/**
 * A panel on the whole screen, the browser's own where it grants one, and
 * where it does not, the panel laid over the whole window instead. A phone's
 * Safari has no full screen for anything but a video, and a browser can refuse
 * the request, and a button that did nothing in either was a dead control.
 *
 * Kept in step with the browser, so Escape and F11 leave the state right too,
 * and Escape closes the laid over panel the way it leaves the browser's own.
 */
export function useFullScreen(ref) {
  const [full, setFull] = useState(false)

  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === ref.current && ref.current != null)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [ref])

  // Escape leaves the browser's own full screen first; only once that is gone
  // does it put this one down.
  useEscape(() => { if (!document.fullscreenElement) setFull(false) }, full)

  const toggle = () => {
    if (full) {
      if (document.fullscreenElement) document.exitFullscreen?.()
      setFull(false)
      return
    }
    const el = ref.current
    if (!el?.requestFullscreen) { setFull(true); return }
    Promise.resolve(el.requestFullscreen()).then(() => setFull(true), () => setFull(true))
  }

  return [full, toggle]
}

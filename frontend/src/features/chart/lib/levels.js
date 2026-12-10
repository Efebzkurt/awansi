// The session levels a chart is asked to show, as rows for the level strip.
//
// Pure, so what each switch puts on the chart can be tested without one. The
// numbers are the venue's own: see features/market/priorday.js for where they
// come from and why nothing here is folded from the bars on screen.

import { pivots } from './indicators.js'

// Which finished period a set of pivots is read from.
export const PIVOT_ANCHORS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
]

/**
 * @param {{day, today, week, month} | null} session
 * @param {object} indicators the pane's settings
 * @param {string} fallback colour for a level with none set
 * @returns {[key: string, label: string, price: number, colour: string][]}
 */
export function levelRows(session, indicators, fallback) {
  const rows = []
  if (!session || !indicators) return rows
  const ind = indicators
  const pair = (key, bar, hi, lo) => {
    const c = ind[key]
    if (!c?.on || !bar) return
    rows.push([`${key}.high`, hi, bar.high, c.colour || fallback])
    rows.push([`${key}.low`, lo, bar.low, c.colourLow || c.colour || fallback])
  }
  pair('pdhl', session.day, 'PDH', 'PDL')
  pair('pwhl', session.week, 'PWH', 'PWL')
  pair('pmhl', session.month, 'PMH', 'PML')
  if (ind.dopen?.on && session.today) {
    rows.push(['dopen', 'DO', session.today.open, ind.dopen.colour || fallback])
  }
  if (ind.piv?.on) {
    const pv = pivots(session[ind.piv.anchor] || null)
    if (pv) {
      const up = ind.piv.colour || fallback
      const down = ind.piv.colourLow || up
      rows.push(['piv.r3', 'R3', pv.r3, up])
      rows.push(['piv.r2', 'R2', pv.r2, up])
      rows.push(['piv.r1', 'R1', pv.r1, up])
      rows.push(['piv.p', 'P', pv.p, up])
      rows.push(['piv.s1', 'S1', pv.s1, down])
      rows.push(['piv.s2', 'S2', pv.s2, down])
      rows.push(['piv.s3', 'S3', pv.s3, down])
    }
  }
  return rows
}

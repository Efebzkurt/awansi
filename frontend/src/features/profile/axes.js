// The axes of the profile's charts, kept apart from the drawing so they
// can be checked on their own. See TimeChart.jsx.

const HOUR = 3600e3
const DAY = 24 * HOUR

/**
 * Round levels across a range of dollars, about `count` of them, on steps of
 * 1, 2 or 5 times a power of ten, so the axis reads $12,400, $12,600 rather
 * than $12,437.18. Only the levels inside the range.
 */
export function niceTicks(lo, hi, count = 4) {
  if (!(hi > lo)) return []
  const raw = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  // The round step nearest the raw one, by ratio, so the count lands close to
  // what was asked rather than always under it.
  const step = [1, 2, 5, 10].map((k) => k * mag)
    .reduce((a, b) => (Math.abs(Math.log(b / raw)) < Math.abs(Math.log(a / raw)) ? b : a))
  const out = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    out.push(Number(v.toFixed(10)))
  }
  return out
}

// The spacings the time axis can take, finest first. Days and longer are
// counted on the calendar, so a line falls on a local midnight however long
// the days around a clock change are.
const STEPS = [
  { ms: HOUR, kind: 'hour', n: 1 },
  { ms: 3 * HOUR, kind: 'hour', n: 3 },
  { ms: 6 * HOUR, kind: 'hour', n: 6 },
  { ms: 12 * HOUR, kind: 'hour', n: 12 },
  { ms: DAY, kind: 'day', n: 1 },
  { ms: 2 * DAY, kind: 'day', n: 2 },
  { ms: 7 * DAY, kind: 'day', n: 7 },
  { ms: 30 * DAY, kind: 'month', n: 1 },
  { ms: 91 * DAY, kind: 'month', n: 3 },
]

/**
 * Where the time axis marks a window from `from` to `to`, drawn `width`
 * pixels wide with at least `gap` between two labels: the finest spacing that
 * fits, from hours across a single day to months across a year. Each mark is
 * a local hour, midnight or first of a month, with what kind it is so its
 * label can be written to suit.
 */
export function timeTicks(from, to, width, gap = 56) {
  if (!(to > from) || !(width > 0)) return { kind: 'day', ticks: [] }
  const fits = Math.max(1, Math.floor(width / gap))
  const step = STEPS.find((s) => (to - from) / s.ms <= fits) || STEPS[STEPS.length - 1]
  const ticks = []
  const d = new Date(from)
  if (step.kind === 'hour') {
    d.setMinutes(0, 0, 0)
    d.setHours(Math.ceil(d.getHours() / step.n) * step.n)
    if (d.getTime() < from) d.setHours(d.getHours() + step.n)
  } else if (step.kind === 'day') {
    d.setHours(0, 0, 0, 0)
    if (d.getTime() < from) d.setDate(d.getDate() + 1)
  } else {
    d.setHours(0, 0, 0, 0)
    d.setDate(1)
    if (d.getTime() < from) d.setMonth(d.getMonth() + 1)
  }
  while (d.getTime() <= to) {
    ticks.push(d.getTime())
    if (step.kind === 'hour') d.setHours(d.getHours() + step.n)
    else if (step.kind === 'day') d.setDate(d.getDate() + step.n)
    else d.setMonth(d.getMonth() + step.n)
  }
  return { kind: step.kind, ticks }
}


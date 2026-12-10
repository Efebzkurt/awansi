// The funding widget's figures, off the funding record the daemon sends for a
// market: the rate and when it is next charged, and the market's context that
// rides on the same frame (open interest, the oracle, the day's volume and the
// price a day ago). Pure, so the arithmetic is tested apart from the screen.

const HOURS_A_YEAR = 24 * 365

/**
 * The rate as a yearly figure, NaN where the venue has not said how long a
 * rate covers: an hourly rate read as an eight-hour one looks eight times
 * cheaper, and a guess is worse than no figure.
 */
export function yearly(rate, intervalH) {
  if (!(intervalH > 0) || !Number.isFinite(rate)) return NaN
  return rate * (HOURS_A_YEAR / intervalH)
}

/** Which side the charge goes from, in words. */
export function whoPays(rate) {
  if (!Number.isFinite(rate) || rate === 0) return 'Nobody pays'
  return rate > 0 ? 'Longs pay shorts' : 'Shorts pay longs'
}

/** How far a price is from another, as a fraction of the second. */
export function apart(price, from) {
  if (!(price > 0) || !(from > 0)) return NaN
  return price / from - 1
}

/** A fraction as a signed percentage, to `dp` places, or '-'. */
export function signedPct(f, dp = 2) {
  if (!Number.isFinite(f)) return '-'
  const v = f * 100
  const sign = v > 0 ? '+' : v < 0 ? '-' : ''
  return `${sign}${Math.abs(v).toFixed(dp)}%`
}

/**
 * A large amount in the fewest characters: 2.93B, 456.7M, 12.3K, 840. For
 * open interest and volume, read for their size, not their last dollar.
 */
export function short(v) {
  if (!Number.isFinite(v)) return '-'
  const a = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (a >= 1e9) return `${sign}${(a / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${sign}${(a / 1e3).toFixed(1)}K`
  if (a >= 10) return `${sign}${a.toFixed(0)}`
  return `${sign}${a.toFixed(2)}`
}

/**
 * Everything the widget writes, from one funding record, or null where there
 * is no record yet. The open interest's value is priced at the mark, which is
 * what the venue margins it at.
 */
export function marketStats(f) {
  if (!f) return null
  const mark = Number(f.mark) || 0
  const oi = Number(f.open_interest) || 0
  return {
    rate: Number(f.rate) || 0,
    intervalH: Number(f.interval_h) || 0,
    yearly: yearly(Number(f.rate) || 0, Number(f.interval_h) || 0),
    nextMS: Number(f.next_ms) || 0,
    mark,
    oracle: Number(f.oracle) || 0,
    basis: apart(mark, Number(f.oracle)),
    oi,
    oiValue: oi > 0 && mark > 0 ? oi * mark : NaN,
    dayVolume: Number(f.day_volume) || NaN,
    dayChange: apart(mark, Number(f.prev_day)),
  }
}

const HOUR_MS = 3600000
const DAY_MS = 24 * HOUR_MS

/**
 * The settled rates of the last `days`, one bar per `bucketH` hours, each the
 * mean of the settlements that fell in it. Null where there is no history yet,
 * which is not the same as an empty one: a venue with no history answers [].
 *
 * Bucketed so a week of hourly settlements is 42 bars rather than 168, which
 * is about as many as a widget this narrow can draw apart.
 */
export function fundingBars(events, nowMS, days, bucketH = 1) {
  if (!Array.isArray(events)) return null
  const span = bucketH * HOUR_MS
  const from = nowMS - days * DAY_MS
  const byStart = new Map()
  for (const e of events) {
    const t = Number(e?.t)
    const r = Number(e?.r)
    if (!(t > from) || t > nowMS || !Number.isFinite(r)) continue
    const k = Math.floor(t / span) * span
    const b = byStart.get(k) || { t: k, sum: 0, n: 0 }
    b.sum += r
    b.n += 1
    byStart.set(k, b)
  }
  return [...byStart.values()]
    .sort((a, b) => a.t - b.t)
    .map((b) => ({ t: b.t, rate: b.sum / b.n, n: b.n }))
}

/** The mean rate over the bars, each weighted by its settlements; NaN for none. */
export function meanRate(bars) {
  let sum = 0
  let n = 0
  for (const b of bars || []) {
    sum += b.rate * b.n
    n += b.n
  }
  return n > 0 ? sum / n : NaN
}


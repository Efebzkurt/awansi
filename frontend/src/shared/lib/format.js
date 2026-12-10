// How numbers and times are written on screen.
//
// Two functions, and they are the whole of it. This file was `data.js` and was
// most of a static-JSON viewer: a delta decoder for a bar series, an aggregator
// that folded bars into coarser ones, and a loader that fetched them from a
// file the Python used to export. None of it had an importer any more, the
// series arrives over the websocket now and `features/market/series.ts` owns its shape,
// and ninety of the file's hundred and twenty lines were unreachable.
//
// What survived is what thirteen files actually import from here, so the file
// is named for that.
/**
 * The locale every date in this product is written in.
 *
 * Pinned, because the alternative is the browser's, and the browser's is the
 * reader's operating system rather than anything this application chose. A
 * Turkish Chrome printed "6 Nis 2027" in the middle of an English sentence.
 *
 * en-GB rather than en-US for the order alone: dates here are written day,
 * month, year. The timezone is untouched, which really is the reader's.
 */
export const DATE_LOCALE = 'en-GB'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// UTC everywhere, deliberately: the candles are stamped in UTC and a local-time axis
// would put the daily boundary somewhere the data does not have one.
export function formatTime(ms, withTime = true) {
  const d = new Date(ms)
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
  if (!withTime) return date
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${date}  ${hh}:${mm}`
}

export function fmt(x, decimals = 2) {
  if (x == null || !isFinite(x)) return '-'
  return x.toLocaleString('en-US', { minimumFractionDigits: decimals,
                                     maximumFractionDigits: decimals })
}

/** An address as a person reads one: the start and the end. */
export function shortAddress(a) {
  const s = String(a || '')
  return s.length > 12 ? `${s.slice(0, 6)}${'\u2026'}${s.slice(-4)}` : s
}

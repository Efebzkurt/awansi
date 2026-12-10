import { DEFAULT_VENUE } from '../../shared/lib/venues.js'
// The same key, from the two parts rather than from a frame. Exported because
// everything that reads this state has to build one.
export const mkey = (venue, symbol) => `${venue || DEFAULT_VENUE}:${symbol}`

// A key back into its two parts. On the first colon only: a market on a
// builder exchange has one of its own, XYZ:TSLAUSDC, and a venue never does.
export const splitKey = (key) => {
  const s = String(key || '')
  const i = s.indexOf(':')
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]
}

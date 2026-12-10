// How long until a bar closes, on a clock.
//
// 04:16 rather than "4m 16s". A bar closing is read at a glance and often out
// of the corner of an eye, and a clock is the shape everybody already parses at
// that speed, the units in the middle of the old form were three characters
// asking to be read before the number they qualified could be.
//
// Fixed width below the hour, so nothing on the axis shifts as the digits run:
// 00:44 rather than 44s, both columns always present. Above it the hour joins
// on the front unpadded, which is the one place the width is allowed to change
// because it changes once an hour rather than once a second.
//
// Its own few lines rather than the funding countdown's, which is the same
// arithmetic in a different register, see fundingIn in ChartPane. That one
// reads in hours and keeps its units.
export function closesIn(ms, now) {
  const s = Math.round((ms - now) / 1000)
  if (!isFinite(s)) return null
  if (s <= 0) return 'closing'
  const h = Math.floor(s / 3600)
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${m}:${sec}` : `${m}:${sec}`
}

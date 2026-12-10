// Figures that are records rather than readings.
//
// Everything else in this terminal is a number: a price that moves, a size a
// person typed, drawn at whatever precision reads best. The history tabs are
// different. What they show is the exchange's own record, and somebody checks
// a fee on them against the exchange's app to the last digit. So these figures
// stay the decimal strings the exchange sent, and nothing here turns one into
// a float, where 0.00781901 could come out as 0.0078190099999.
//
// Two changes are made, and neither changes the value: trailing zeros after
// the point are dropped (a venue can write an average of 1.37570 beside a price
// of 1.3757, and they are the same number), and the whole part is grouped in
// thousands the way every other figure on the screen is.

const PLAIN = /^-?\d+(\.\d+)?$/

/** Whether s is a plain decimal this file can write. */
export function isDecimal(s) {
  return typeof s === 'string' && PLAIN.test(s.trim())
}

/** Whether s is a decimal equal to zero, "0", "0.00000" or "-0". */
export function isZero(s) {
  if (!isDecimal(s)) return false
  return /^-?0*(\.0*)?$/.test(s.trim())
}

/** Whether s is a decimal below zero. */
export function isNegative(s) {
  return isDecimal(s) && s.trim().startsWith('-') && !isZero(s)
}

/**
 * The exchange's figure, written for reading.
 *
 * Anything that is not a plain decimal, an empty string included, is the
 * placeholder rather than a guess: a history row with a figure nobody can vouch
 * for shows that it has none.
 */
export function exact(s) {
  if (!isDecimal(s)) return '-'
  let t = s.trim()
  let sign = ''
  if (t.startsWith('-')) { sign = '-'; t = t.slice(1) }
  let [whole, frac = ''] = t.split('.')
  whole = whole.replace(/^0+(?=\d)/, '')
  frac = frac.replace(/0+$/, '')
  if (whole === '0' && frac === '') sign = ''
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return sign + grouped + (frac ? `.${frac}` : '')
}

/** exact, with a plus on a positive figure. For a profit or a loss. */
export function signed(s) {
  const out = exact(s)
  if (out === '-' || out === '0' || out.startsWith('-')) return out
  return `+${out}`
}

/**
 * The exchange's figure to a fixed number of places, for an amount of money:
 * two by default, the cents of a dollar stablecoin. Rounded half away from
 * zero on the digits themselves, never through a float, and grouped in
 * thousands as `exact` writes it. A loss too small to reach a cent keeps its
 * minus, -0.00, so it does not read as nothing.
 */
export function rounded(s, places = 2) {
  if (!isDecimal(s)) return '-'
  let t = s.trim()
  const neg = t.startsWith('-')
  if (neg) t = t.slice(1)
  const [whole, frac = ''] = t.split('.')
  let n = BigInt((whole || '0') + frac.slice(0, places).padEnd(places, '0'))
  if ((frac[places] || '0') >= '5') n += 1n
  const digits = n.toString().padStart(places + 1, '0')
  const w = digits.slice(0, digits.length - places).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const out = places > 0 ? `${w}.${digits.slice(digits.length - places)}` : w
  return neg && !isZero(s) ? `-${out}` : out
}

/** rounded, with a plus on a positive figure. For a profit or a loss. */
export function signedRounded(s, places = 2) {
  const out = rounded(s, places)
  if (out === '-' || out.startsWith('-') || isZero(s)) return out
  return `+${out}`
}

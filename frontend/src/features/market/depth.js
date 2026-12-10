// Price grouping, shared by the book and the ladder.
//
// A book at its native tick size is the truth and is usually unreadable: BTCUSDT quotes
// in tenths of a dollar, so thirteen rows of it cover about a dollar and a half and
// tell you nothing about where the size actually is. Grouping adds neighbouring prices
// together into coarser bands, and the question changes from "what is resting at
// 77,000.4" to "how much is there between 77,000 and 77,100".
//
// The steps are multiples of the instrument's own tick rather than fixed numbers. On
// BTCUSDT that gives 0.1, 1, 10, 100, 1000; on a coin quoting in ten-thousandths it
// gives 0.0001 through 1. A fixed list would offer BTC a grouping finer than its tick
// and offer that coin five steps it can never fill.
//
// Five, up to ten thousand ticks. Four stopped at a hundred dollars of BTC, which is
// finer than exchanges' own ladders go, and a thousand-wide band is how somebody sees the shelf of size a few percent out
// rather than the shape of the touch. The venue's tick stays the floor: there is
// nothing under it to group.
export const GROUPS = [1, 10, 100, 1000, 10000]

// How many decimals a step needs to be written out in full.
//
// The exponent branch is the whole of it. JavaScript writes any number below
// 1e-6 in exponential notation, String(1e-7) is "1e-7", not "0.0000001",
// so reading the decimals off the text found no point and fell back to two.
// 1MBABYDOGEUSDT ticks in 1e-7 and trades around 0.0012, so every price in the
// book and every price in the ladder was rounded to 0.00: a whole panel of
// zeroes on every market that ticks finer than a millionth.
function decimalsOf(step) {
  if (!(step > 0) || step >= 1) return 0
  const s = String(step)
  const e = s.indexOf('e')
  if (e < 0) return s.split('.')[1]?.length ?? 0
  // "1.5e-7" is one decimal in the mantissa and seven more from the exponent.
  const mantissa = s.slice(0, e).split('.')[1]?.length ?? 0
  return Math.max(0, mantissa - Number(s.slice(e + 1)))
}

/**
 * The grouping steps on offer for an instrument, coarsest last.
 *
 * Every step, on every venue. These were filtered for a while by how far the
 * exchange's own book reaches, so the coarse groupings have less to put in
 * their rows, and that was the wrong call twice over. The exchange's own
 * ladder offers those steps against the same book, a grouping with two full
 * bands in it still answers "where is the size", and a picker that offers four
 * steps on one venue and two on another reads as the terminal being broken on
 * the second.
 *
 * A thin band is the venue's depth showing through, which is a fact about the
 * market worth seeing rather than one worth hiding.
 */
export function groupsFor(tickSize) {
  const tdp = decimalsOf(tickSize)
  return GROUPS.map((mult) => ({
    mult,
    step: tickSize * mult,
    // Every multiple is a power of ten, so a step ten times coarser needs one decimal
    // fewer. Computed rather than read off the step itself, because tickSize * 100 is
    // the kind of arithmetic that produces 10.000000000000002.
    dp: Math.max(0, tdp - Math.round(Math.log10(mult))),
  }))
}

/**
 * Which band a price falls in, as an integer count of steps.
 *
 * Bids round down and asks round up, so a band always names a price at least as good as
 * everything inside it, the 77,000 bid band holds every bid from 77,000 up, and you
 * can be sure of getting at least that. Rounding to nearest instead would put half of a
 * band's size on the wrong side of the price it claims.
 *
 * The epsilon is not paranoia: 77000.1 / 0.1 is 770000.9999999999 in binary floating
 * point, and a bare floor puts that level a whole tick below where it is.
 */
export function bandOf(price, step, up) {
  const n = price / step
  return up ? Math.ceil(n - 1e-6) : Math.floor(n + 1e-6)
}

/**
 * Levels added together into bands, best first.
 * @returns {{k: number, p: number, s: number}[]} k is the band index, p the price it
 *   stands for, s the total size resting in it.
 */
export function aggregate(levels, step, up) {
  const by = new Map()
  for (const l of levels || []) {
    const k = bandOf(l.p, step, up)
    by.set(k, (by.get(k) || 0) + l.s)
  }
  return [...by.keys()]
    .sort((a, b) => (up ? a - b : b - a))
    .map((k) => ({ k, p: k * step, s: by.get(k) }))
}

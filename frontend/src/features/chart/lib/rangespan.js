// A bar measured in price rather than in time.
//
// All of it is arithmetic on two numbers, what a market costs and what it
// ticks in, and none of it needs a component, which is where it was: halfway
// down ChartPane.jsx, above the button that reads it.
//
// The reasoning below is the point of the file. A range span cannot be a fixed
// number of dollars, because ten dollars is a fine bar on BTCUSDT and is fifty
// times the entire price of ADA; and it cannot be a fixed fraction of price
// either, because tick size is 0.00013% of price on BTCUSDT and 0.05% on
// ADAUSDT, so the same fraction lands under a single tick on the coarse ones.
// Every constant here is one end of that.

const RANGE_RE = /^([1-9][0-9]*)r$/
export const isRangeTf = (tf) => RANGE_RE.test(String(tf || ''))
export const rangeTicks = (tf) => Number(RANGE_RE.exec(String(tf || ''))?.[1] || 0)

// Matches maxRangeTicks in internal/domain/interval.go, which refuses the rest.
// Checked here too so a typo is corrected under the cursor rather than becoming
// a subscription the server rejects.
export const MAX_RANGE_TICKS = 100_000

// What a range chart opens at when the pane has been on a clock until now, as a
// fraction of price.
//
// A fixed dollar figure cannot be the default: ten dollars is a fine bar on
// BTCUSDT at 77,000 and is fifty times the entire price of ADA. A fraction of
// price travels, so the first bar is legible whichever market you switched
// from.
//
// The floor is what stops the other end of the same problem. Tick size is not a
// constant fraction of price across crypto, it is 0.00013% of price on
// BTCUSDT and 0.05% on ADAUSDT, a spread of nearly four hundred times, so on
// a market with a coarse tick this fraction can land under a single tick, and a
// one-tick range bar closes on almost every print.
const DEFAULT_RANGE_FRACTION = 0.0005
const MIN_DEFAULT_TICKS = 10

/** The span a pane should open at on this market, in ticks. */
export function defaultTicks(price, tickSize) {
  if (!(price > 0) || !(tickSize > 0)) return 100
  const ticks = Math.round((price * DEFAULT_RANGE_FRACTION) / tickSize)
  return Math.min(MAX_RANGE_TICKS, Math.max(MIN_DEFAULT_TICKS, ticks))
}

/**
 * The offered spans, in the quote currency: a 1-2-5 ladder around the default.
 *
 * A fixed list of numbers cannot work across these markets, $10, $25, $50 is
 * a sensible menu on BTCUSDT and is above the entire price of most of the book,
 * so the ladder is generated from what a sensible bar is on this instrument
 * and then rounded to figures somebody would have typed. Five rungs: enough to
 * cover fast and slow on one market without becoming a list to read.
 *
 * It climbs from the default rather than straddling it. The first version hung
 * two rungs below, which on BTCUSDT offered $10 and $20 bars, a tenth of a
 * percent of price and less, which is inside the noise: the bar closes on
 * almost every push and the chart is a wall of same-sized candles with no shape
 * in it. Nothing under a bar somebody would actually read is worth a rung, so
 * the two below the default are gone and the ladder gained two at the top,
 * where a slow bar for reading a whole day lives.
 */
export function spanOptions(price, tickSize) {
  const base = defaultTicks(price, tickSize) * (tickSize > 0 ? tickSize : 1)
  if (!(base > 0)) return []
  // The rung of the 1-2-5 ladder at or below the default. The offered spans
  // start one step above it, so the smallest on the menu is about the default
  // bar and everything else is slower.
  const mag = Math.pow(10, Math.floor(Math.log10(base)))
  const norm = base / mag
  const start = (norm >= 5 ? 5 : norm >= 2 ? 2 : 1) * mag
  const ladder = [start * 2, start * 5, start * 10, start * 20, start * 50]
  const out = []
  for (const money of ladder) {
    const ticks = Math.round(money / (tickSize > 0 ? tickSize : 1))
    if (ticks < 1 || ticks > MAX_RANGE_TICKS) continue
    if (!out.some((o) => o.ticks === ticks)) out.push({ ticks, money })
  }
  return out
}

/**
 * The rung of a market's ladder nearest a span, in ticks.
 *
 * Nearest by ratio rather than by difference, because the ladder is
 * multiplicative: between the $40 and the $100 rung, a $70 bar is a third
 * slower than the one and a third faster than the other, and the figure that
 * says so is 70/40 against 100/70, not 30 against 30.
 *
 * Falls back to the plain rounding when the market has no ladder at all, which
 * is a market so fine or so dear that every rung is past what the server
 * accepts. A span outside the menu is worse than one on it, and no span at all
 * is worse than either.
 */
function nearestRung(ticks, options) {
  if (!options.length || !(ticks > 0)) {
    return Math.min(MAX_RANGE_TICKS, Math.max(1, Math.round(ticks)))
  }
  let best = options[0]
  for (const o of options) {
    if (Math.abs(Math.log(o.ticks / ticks)) < Math.abs(Math.log(best.ticks / ticks))) best = o
  }
  return best.ticks
}

/**
 * The span a range chart opens at, in ticks.
 *
 * The default bar, rounded onto the same 1-2-5 ladder the menu is built from,
 * it is the smallest rung of it. Opening straight off the fraction put the
 * chart on a bar that was nowhere on its own menu: BTCUSDT at 79,200 opened at
 * $39.60 with $40 the smallest span offered, so nothing in the list was lit and
 * the forty cents between them could not be accounted for by anything on
 * screen. The fraction still decides which rung; it just stops being the
 * answer.
 *
 * The ladder is what a person picking a bar size sees, and the chart should
 * open on something they could have picked.
 */
export function openingTicks(price, tickSize) {
  const first = spanOptions(price, tickSize)[0]
  return first ? first.ticks : defaultTicks(price, tickSize)
}

/**
 * The span a pane should open at on one market, or the clock when it cannot be
 * sized.
 *
 * A market that has not been priced yet, the first second after a cold load,
 * or one being switched to before its book arrives, has no tick and no price
 * to size a span from. A bar of the wrong height that the user has to notice
 * and fix is worse than a timeframe they can see is a timeframe, so the answer
 * is the clock rather than a guess.
 */
export function rangeSpanFor(market, fallbackTf) {
  const { price = 0, tick = 0 } = market || {}
  if (!(tick > 0) || !(price > 0)) return fallbackTf
  return `${openingTicks(price, tick)}r`
}

/**
 * The same bar, on another market.
 *
 * A range span is a distance, and a distance means different things on
 * different instruments: a dollar is a rounding error on BTCUSDT and most of a
 * percent on XRPUSDT, so carrying the figure across gives one chart a bar every
 * few seconds and the other a bar every few days. What is worth keeping is not
 * the distance but what the user chose it as, a fraction of price, which is
 * the thing that makes two range charts comparable at all.
 *
 * So the span is read back as a fraction of the market it was set on and
 * re-expressed in the ticks of the market it is going to. A span of 0.05% of
 * BTCUSDT arrives as 0.05% of XRPUSDT, and both charts close a bar about as
 * often as each other.
 *
 * The fraction says which bar, and the arriving market's own ladder says which
 * rung of its menu that bar is. Carrying the fraction on its own was the same
 * bug openingTicks was written for, one market further along: 0.05195% of
 * price is a $40 bar on BTCUSDT and $0.0000416 of DOGEUSDT, where the smallest
 * bar the picker offers is $0.0002, so the chart arrived five times under
 * anything it could have been set to, nothing in the menu was lit, and a
 * four-tick bar closed on almost every print. Carried out and back it came
 * home at $37.50 against a menu starting at $40.
 *
 * So the rung, and on a coarse market that means the bar gets slower than the
 * one it left: DOGEUSDT cannot draw a bar as fine as BTCUSDT's without it
 * being a couple of ticks, and a bar that is a couple of ticks is noise. What
 * comes back the other way is then the bar that was really on screen, $200
 * rather than the $40 it set out as, because $0.0002 of DOGEUSDT is a quarter
 * of a percent of price and that is what a quarter of a percent of BTCUSDT
 * costs.
 *
 * When either market cannot be measured, the new one's own default span stands
 * in, and if that cannot be sized either, the pane falls back to the clock.
 */
export function spanCarriedTo(tf, from, to, fallbackTf) {
  const f = from || {}
  const t = to || {}

  const fraction = f.price > 0 ? (rangeTicks(tf) * (f.tick || 0)) / f.price : 0
  if (!(fraction > 0)) return rangeSpanFor(t, fallbackTf)
  if (!(t.tick > 0) || !(t.price > 0)) return rangeSpanFor(t, fallbackTf)

  const ticks = (t.price * fraction) / t.tick
  return `${nearestRung(ticks, spanOptions(t.price, t.tick))}r`
}

/**
 * What a market is trading at, from whichever source has it.
 *
 * The top of its book if it is charted, and the watchlist's last price if it is
 * not. The second source is what makes a span survive a change of symbol: the
 * market being moved to has no book open yet, the subscription follows the
 * change rather than preceding it, but the watchlist has been carrying its
 * price all along.
 *
 * Zero when neither has arrived, which every caller reads as "cannot size this"
 * and answers with a timeframe instead of a guess.
 */
export function priceFrom(quote, ticker) {
  if (quote?.bid > 0 && quote?.ask > 0) return (quote.bid + quote.ask) / 2
  return ticker?.last > 0 ? ticker.last : 0
}


/**
 * The range spans, as rows of the chart's one bar-size select.
 *
 * Range bars sit in the same list as the timeframes because they answer the
 * same question, how this market is cut into bars: six answers are a length of
 * time and these are a length of price. Each row is a span in ticks, which is
 * what the venue quotes in, so a bar sized by one always lands on the price
 * grid, and is shown as the money it comes to, which is what anybody pictures.
 *
 * Shown at the instrument's own precision, so a span of four ten-thousandths is
 * not written as zero, with trailing zeros off: a $40 bar written "40.0" reads
 * as a number that has been rounded rather than one somebody picked. The
 * dollar sign rather than the asset, because every quote asset here is a
 * dollar stablecoin and this is the tightest strip on screen. The button says
 * which list the value came from, "Range - $40", beside "Time - 5m".
 *
 * The span the chart is on joins the ladder when it is not one of its rungs: a
 * span set on another day at another price is still what is drawn, and has to
 * be what the select says.
 */
export function rangeOptions(tf, price, tickSize) {
  const dp = tickSize > 0 ? Math.min(8, Math.max(0, Math.ceil(-Math.log10(tickSize)))) : 2
  const money = (t) => {
    if (!(tickSize > 0)) return String(t)
    const fixed = (t * tickSize).toFixed(dp)
    return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed
  }
  const spans = spanOptions(price, tickSize).map((o) => o.ticks)
  const on = isRangeTf(tf) ? rangeTicks(tf) : 0
  const rungs = on && !spans.includes(on) ? [...spans, on].sort((a, b) => a - b) : spans
  return rungs.map((t) => ({
    value: `${t}r`, label: `$${money(t)}`, button: `Range - $${money(t)}`, group: 'range',
  }))
}

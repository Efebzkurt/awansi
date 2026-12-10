// Reading a market's name, for the places that have nothing better to go on.
//
// The instrument list is the authority on what a symbol is made of: it carries
// `base` and `quote` as the venue itself reports them, and anywhere an
// instrument is in hand that is what to use. These exist for the two cases
// where one is not: a row restored from localStorage before the list has
// loaded, and a resting order that names a symbol and nothing else.
//
// Written once here because it was written three times: ChartPane had the good
// version, Blotter had a regex of its own, and Watchlist stripped USDT alone
// and stored "BTCUSDC" as a base asset on any row added from the picker.

// Only the suffixes the venues actually use, longest first so USDT and USDC are
// tried before USD. A symbol quoted in none of them is left whole, which is the
// right answer for anything this list has not caught up with.
export const QUOTES = ['USDT', 'USDC', 'USD']

/**
 * The builder exchange a market lists on, lower case as the venue writes it,
 * or an empty string for the main list. Hyperliquid's xyz lists stocks,
 * indices, commodities and currencies beside the crypto, and its markets are
 * named with the exchange in front: XYZ:TSLAUSDC.
 */
export function dexOf(symbol) {
  const s = String(symbol || '')
  const i = s.indexOf(':')
  return i > 0 ? s.slice(0, i).toLowerCase() : ''
}

/**
 * A market's name wherever it is shown, in a row, a title or a sentence: the
 * wire's exchange prefix off, so xyz's XYZ:TSLAUSDC reads TSLAUSDC like BTCUSDC.
 */
export function shownSymbol(symbol) {
  const s = String(symbol || '')
  const i = s.indexOf(':')
  return i > 0 ? s.slice(i + 1) : s
}

/** The contract without the currency it is quoted in, or its exchange. */
export function baseOf(symbol) {
  let s = String(symbol || '').toUpperCase()
  const i = s.indexOf(':')
  if (i > 0) s = s.slice(i + 1)
  for (const q of QUOTES) {
    if (s.length > q.length && s.endsWith(q)) return s.slice(0, -q.length)
  }
  return s
}

/**
 * The currency a contract is quoted in, or an empty string where the name does
 * not say.
 *
 * Empty rather than a guess, because a figure labelled with the wrong currency
 * is worse than one labelled with nothing: the reader cannot tell it is wrong.
 */
export function quoteOf(symbol) {
  const s = String(symbol || '').toUpperCase()
  for (const q of QUOTES) {
    if (s.length > q.length && s.endsWith(q)) return q
  }
  return ''
}

/**
 * The currency every market settles in. Hyperliquid has no USDT perpetual at
 * all: every market is margined and settled in USDC.
 */
export function settleOf() {
  return 'USDC'
}

/**
 * The market on this exchange for a saved symbol: the symbol itself where the
 * list has it, else the contract with the same base asset in USDC, or null
 * where the exchange lists none.
 *
 * A screen saved before the terminal traded on Hyperliquid alone can name
 * BTCUSDT, which is BTCUSDC here, and a pane that kept the old name would ask
 * for a market that does not exist.
 *
 * Only ever within one exchange: GOLDUSDT is a coin, and xyz's gold, whose
 * base is also GOLD, is not what it was saved as.
 */
export function symbolOnVenue(symbol, instruments) {
  if (!symbol || !instruments) return null
  if (instruments[symbol]) return symbol
  const base = baseOf(symbol)
  const dex = dexOf(symbol)
  const settle = settleOf()
  let fallback = null
  for (const inst of Object.values(instruments)) {
    if (String(inst.base || '').toUpperCase() !== base) continue
    if ((inst.dex || '') !== dex) continue
    if (String(inst.quote || '').toUpperCase() === settle) return inst.symbol
    fallback = fallback || inst.symbol
  }
  return fallback
}

/**
 * A saved watchlist row as it reads on this exchange: on the exchange's own
 * contract for the same coin, see symbolOnVenue. The quote moves with the
 * symbol: a row that kept USDT was priced off BTCUSDC and still labelled USDT.
 * The row itself is not changed, so an edit can still save it under the name
 * it was saved as.
 */
export function rowOnVenue(row, instruments) {
  const to = symbolOnVenue(row.symbol, instruments)
  if (!to || to === row.symbol) return row
  return { ...row, symbol: to, quote: String(instruments[to]?.quote || quoteOf(to)).toUpperCase() }
}

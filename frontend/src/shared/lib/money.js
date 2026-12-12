// Small money questions the ticket asks before the exchange is troubled with
// them.
//
// The answers here are advisory. The venue decides whether an order is
// affordable and the server checks it again before sending, this exists so
// the ticket can say "that needs more margin than you have" while it is being
// typed, rather than after a round trip.

/**
 * Whether an order's margin is genuinely more than the account has.
 *
 * Toleranced to half a cent, and that is the whole point of the function. Both
 * figures are shown to the cent, so a refusal decided on the eleventh decimal
 * produced "that needs 992.05 USDT of margin and you have 992.05", a message
 * that reads as a bug in the account rather than a limit, because by every
 * number on screen it is wrong. A check that can contradict its own display is
 * a check stated at the wrong resolution.
 *
 * Half a cent because that is what rounding to the cent can hide. Anything
 * short by less than the smallest unit either number is quoted in is not short.
 */
export function exceedsFree(margin, free) {
  if (!Number.isFinite(free)) return false
  return margin - free > 0.005
}

/**
 * A position's unrealised profit or loss as a percentage of what the position
 * is worth, at the mark (the entry before there is one). NaN when it is worth
 * nothing. The price move, leverage left out: what roiOf falls back to when it
 * cannot work out the margin.
 */
export function pnlPct(p) {
  const notional = p.qty * (p.mark || p.entry)
  return notional > 0 ? (p.upnl / notional) * 100 : NaN
}

/**
 * An open position's return the way Binance and MEXC print it beside the pnl:
 * the unrealised profit over the initial margin, which is the entry value over
 * the leverage. 2% on the price at 10x is 20%.
 *
 * `{ pct, roi }`: `roi` is false when the leverage is not known, and `pct` is
 * then the price move (pnlPct) rather than a return on a margin nobody can
 * state. The positions row and the share card both read this, so the figure
 * posted is the figure on the row.
 */
export function roiOf(p) {
  const margin = p.leverage > 0 ? (p.qty * p.entry) / p.leverage : 0
  return margin > 0
    ? { pct: (p.upnl / margin) * 100, roi: true }
    : { pct: pnlPct(p), roi: false }
}

/**
 * The collateral assets worth a dollar each, near enough to add up without a
 * rate. Mirrors domain.DollarAssets; see it for why this is an allow list.
 *
 * Anything missing here keeps its own row in its own units and stays out of
 * the dollar total.
 */
export const DOLLAR_ASSETS = new Set([
  'USDT', 'USDC', 'USD1', 'BUSD', 'FDUSD', 'TUSD', 'USDP', 'DAI',
])

/**
 * Everything one venue holds that can be stated in dollars.
 *
 * Mirrors VenueBalance.Worth on the server, which is what /api/balances totals,
 * so the header and the endpoint cannot disagree about the same account.
 *
 * The sum of the dollar rows rather than the settle asset's line: an account
 * with half its margin in USDC has that money too. Restricted to the assets
 * that are a dollar, because the sum has no rate in it.
 */
export function venueWorth(balance) {
  if (!balance) return 0
  if (!balance.assets) return balance.equity || 0
  return balance.assets.reduce(
    (sum, r) => (DOLLAR_ASSETS.has(r.asset) ? sum + (r.total || 0) : sum), 0,
  )
}

/**
 * Whether a Hyperliquid balance is held apart by exchange: split into the main
 * account and xyz (`balance.dexes`) and not shared between them, which is a
 * manual account. USDC is then moved between them by hand, and each one's
 * figure is worth showing on its own.
 */
export const dexesApart = (b) => Array.isArray(b?.dexes) && b.dexes.length > 1 && !b.shared

/** What one of those purses is called: the main account holds the crypto list. */
export const dexLabel = (dex) => (dex ? dex : 'Crypto')

/**
 * What a venue's balance makes available to an order in one quote asset.
 *
 * The browser's half of a rule the server holds too, in VenueBalance.FreeFor.
 * Both have to agree or the ticket offers a size the server then refuses, and
 * the reader is told no by a terminal that had just said yes.
 *
 * Returns undefined where nothing is known, and that is the one place the two
 * halves differ on purpose. The server answers a balance it has not read with
 * the settle asset's figure, because it must not invent a refusal and the venue
 * is still the gate behind it. Here the question is what to draw, and a figure
 * nobody has read drawn as a number is the "$0 then $25" sequence the header
 * refuses to show.
 *
 * @param {object|null} balance one venue's balance, as the wire sends it
 * @param {string} quote the symbol's quote asset
 * @param {string} [dex] the builder exchange the market lists on, '' for the
 *   main list. On a manual Hyperliquid account xyz is a purse of its own, and
 *   an xyz order draws on what was moved there, `balance.dexes`.
 * `crossWallet` and `crossUpnl` are what backs cross positions: the wallet
 * without any isolated margin, and the cross positions' PnL alone. Undefined
 * where the venue did not report them, which leaves a cross liquidation
 * unestimated rather than estimated off the wrong figure.
 *
 * @returns {{asset: string, free: number, equity: number,
 *   crossWallet: number|undefined, crossUpnl: number|undefined}|null}
 */
export function collateralFor(balance, quote, dex = '') {
  if (!balance) return null
  const asset = String(quote || '').toUpperCase()

  // A builder exchange's own purse, once the split has been read. Its cross
  // wallet is not reported apart, so a cross liquidation there is left
  // unestimated rather than worked out from the main account's.
  if (dex && Array.isArray(balance.dexes)) {
    const row = balance.dexes.find((d) => d.dex === dex)
    return {
      asset: asset || balance.asset,
      free: row ? row.free : 0,
      equity: row ? row.equity : 0,
      crossWallet: undefined,
      crossUpnl: undefined,
    }
  }


  // No sheet read yet. Undefined figures, so every reader draws a dash rather
  // than a zero it would have to take back.
  if (!balance.assets) {
    return {
      asset: asset || balance.asset, free: undefined, equity: undefined,
      crossWallet: undefined, crossUpnl: undefined,
    }
  }
  if (!asset) return null

  // Read, and absent means empty: a venue does not carry a row for a currency
  // the account has never held.
  const row = balance.assets.find((r) => r.asset === asset)
  return {
    asset,
    free: row ? row.free : 0,
    equity: row ? row.total : 0,
    crossWallet: row ? row.cross_wallet : 0,
    crossUpnl: row ? (row.cross_upnl || 0) : 0,
  }
}

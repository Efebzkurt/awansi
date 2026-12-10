// Where an order not yet placed would be liquidated.
//
// Once a position exists the exchange says where it is liquidated, and that is
// the figure drawn. This is for the moment before: the ticket and a plan on the
// chart, where an exchange's own order form shows an estimate and this terminal
// used to show nothing.
//
// An estimate, and every reader has to present it as one. It is the standard
// formula for one-way mode, fed from the leverage ladder, but a limit that half
// fills, a funding payment or a fee all move the real figure, and in cross the
// rest of the account moves it continuously.

import { atLiveMark } from './position.js'
import { collateralFor } from '../../shared/lib/money.js'
import { dexOf } from '../../shared/lib/symbol.js'

const SIGN = { long: 1, short: -1 }

// The fee opening a position takes out of the collateral behind it, as a share
// of the order's notional: a taker rate of 0.05%, which is not checked against
// Hyperliquid's own fee schedule yet.
//
// In cross it comes out of the wallet, and the order form it was calibrated on
// deducts it:
// 27.0564 in the wallet, 180 of notional, and the form's figure lands on
// 26.9664.
//
// In isolated it comes out of the position's own margin, which the form does not
// show and a real position does. 60 DOGE at 0.08402 on 10x posted 0.50412 and
// the venue reported an isolated wallet of 0.5021994, liquidated at 0.07614495.
// Without the fee the estimate put that 0.04% further from the price than the
// venue did, which is the wrong way to be wrong; with it, 0.015% nearer.
//
// An account on a lower fee tier is a fraction of a cent more generous than
// this, in the safe direction.
export const OPEN_FEE = 0.0005

// How far past the book the estimate assumes a market order fills,
// as a share of the price: above the best ask for a buy, below the best bid
// for a sell.
//
// Read back from the form's own liquidation prices on XRPUSDT and SOLUSDT at
// several sizes. The fill that explains every one of them is the ask times
// 1.0015 or the bid times 0.9985, and it scales with the price, not the size.
export const MARKET_SLIPPAGE = 0.0015

/**
 * The price an estimate is worked at.
 *
 * A limit is worked at its price and a stop at its trigger, on either side of
 * the market: the form does not assume a limit through the book fills at the
 * book. A market order is worked past the book by MARKET_SLIPPAGE and cut, not
 * rounded, to `precision` places, which is the venue's price precision and not
 * the tick's decimals. With no bid or ask to work from, a market order stays at
 * `price`, the live price.
 *
 * @param {{mode: string, side: 'long'|'short', price: number,
 *          quote?: {bid: number, ask: number} | null, precision: number}} order
 */
export function estimateEntry({ mode, side, price, quote, precision }) {
  if (mode !== 'market') return price
  const book = side === 'long' ? quote?.ask : quote?.bid
  if (!(book > 0)) return price
  const fill = book * (side === 'long' ? 1 + MARKET_SLIPPAGE : 1 - MARKET_SLIPPAGE)
  const scale = 10 ** precision
  // The nudge keeps a product that lands on a boundary, 1.29900000 held as
  // 1.2989999999, from losing a whole place.
  return Math.floor(fill * scale + 1e-6) / scale
}

/**
 * The rung of the ladder a position of this notional sits on.
 *
 * The first rung whose cap reaches it. Past the last cap the venue would refuse
 * the order, so the last rung stands in rather than no answer.
 *
 * @param {Array<{max_notional: number, mmr?: number, cum?: number}>} tiers
 * @param {number} notional
 */
export function rungFor(tiers, notional) {
  if (!tiers?.length || !(notional > 0)) return null
  return tiers.find((t) => notional <= t.max_notional) || tiers[tiers.length - 1]
}

/**
 * The liquidation price for a one-way position.
 *
 *   LP = (WB + cum + rest - s * Q * EP) / (Q * MMR - s * Q)
 *
 * WB is the collateral behind the position: its own margin in isolated, the
 * account's cross wallet in cross. `rest` is what the other cross positions add
 * to or take from it, their unrealised PnL less their maintenance margin, and
 * zero in isolated.
 *
 * Zero when anything it needs is missing, or when the answer is not a price: a
 * cross account big enough to carry the position through zero has no
 * liquidation price at all, and printing a negative one would be a number
 * nobody can do anything with.
 */
export function liquidationPrice({ side, qty, entry, wallet, rest = 0, rung }) {
  const s = SIGN[side]
  const q = Math.abs(qty)
  if (!s || !(q > 0) || !(entry > 0) || !Number.isFinite(wallet)) return 0
  if (!rung || !(rung.mmr > 0)) return 0
  const lp = (wallet + (rung.cum || 0) + rest - s * q * entry) / (q * rung.mmr - s * q)
  return Number.isFinite(lp) && lp > 0 ? lp : 0
}

/**
 * The estimate for an isolated order.
 *
 * The margin an isolated order posts is its notional over the leverage, and
 * that margin is all the position has. Adding to a position already open on
 * the same side merges into it: the entry blends, the size sums, and the
 * margin already in the position is added to what the order posts.
 *
 * `held` is that open position, or null. Its wallet has to be the venue's own
 * figure; without it there is no honest answer, so there is none.
 */
export function isolatedLiquidation({ side, qty, entry, leverage, tiers, held = null }) {
  const q = Math.abs(qty)
  if (!(q > 0) || !(entry > 0) || !(leverage > 0)) return 0
  let size = q
  let at = entry
  // What the order posts, less the fee the venue takes out of it. See OPEN_FEE.
  let wallet = (q * entry) / leverage - q * entry * OPEN_FEE
  if (held) {
    const hq = Math.abs(held.qty)
    if (!(hq > 0) || !(held.entry > 0) || !(held.wallet > 0)) return 0
    size = hq + q
    at = (hq * held.entry + q * entry) / size
    wallet += held.wallet
  }
  return liquidationPrice({ side, qty: size, entry: at, wallet, rung: rungFor(tiers, size * at) })
}

/**
 * Where an isolated position already at the venue would be liquidated if its
 * own margin were `wallet`.
 *
 * The other side of isolatedLiquidation, and a shorter sum, because everything
 * but the margin is the exchange's own figure: the position exists, so there is
 * no fill to assume and no opening fee to take off. Adding margin is the one
 * thing that moves a position's liquidation price without changing its size,
 * and this is what the dialog shows before the transfer is sent.
 *
 * The rung is the one the position's notional sits on, measured at its entry,
 * the way every other estimate here measures it.
 *
 * Checked against the venue twice, on a 4.3 XRPUSDT long entered at 1.3648 with
 * 0.29 of margin on it, liquidated at 1.3038 by the venue. Adding 1 was worked out
 * here as 1.0700 and the venue then reported 1.0700; taking 0.5 back off was
 * worked out as 1.1869 and the venue reported 1.1869. Exact to the tick both
 * times, which is what a position already at the exchange should give: nothing
 * about the fill is being assumed.
 *
 * Zero where there is no honest answer: no ladder, no position, or a margin
 * that no longer puts the price above nothing.
 */
export function liquidationWithMargin({ side, qty, entry, wallet, tiers }) {
  const q = Math.abs(qty)
  if (!(q > 0) || !(entry > 0)) return 0
  return liquidationPrice({ side, qty: q, entry, wallet, rung: rungFor(tiers, q * entry) })
}

/**
 * The maintenance margin a position of this size needs at this price, or NaN
 * where its ladder does not say.
 */
export function maintenanceOf(tiers, qty, price) {
  const notional = Math.abs(qty) * price
  const rung = rungFor(tiers, notional)
  if (!rung || !(rung.mmr > 0)) return NaN
  return notional * rung.mmr - (rung.cum || 0)
}

/**
 * What the cross positions on one collateral put into an estimate, at the
 * venue's latest mark.
 *
 * The cross PnL came from the balance sheet, which is polled every thirty
 * seconds, while every position on it now has the venue's mark every second:
 * from its chart's feed, or from the daemon's mark board where it has no
 * chart. Each position is carried to that mark, see atLiveMark, and their PnL
 * summed is the sheet's cross PnL as of now. The other positions' maintenance
 * is worked out at the same marks.
 *
 * `positions` are the cross positions backed by that collateral, as the wire
 * sends them, this market's included; `markFor(symbol)` is a market's funding
 * record and `tiersFor(symbol)` its ladder. Returns what crossLiquidation
 * takes: `upnl`, `others`, and `heldUpnl` for the position on `symbol`, zero
 * where there is none.
 */
export function crossBacking(positions, symbol, markFor, tiersFor) {
  let upnl = 0
  let heldUpnl = 0
  const others = []
  for (const held of positions) {
    const p = atLiveMark(held, markFor(held.symbol))
    upnl += p.upnl || 0
    if (p.symbol === symbol) {
      heldUpnl = p.upnl || 0
      continue
    }
    others.push({ qty: p.qty, mark: p.mark || p.entry, upnl: p.upnl || 0, tiers: tiersFor(p.symbol) })
  }
  return { upnl, others, heldUpnl }
}

/**
 * The estimate for a cross order.
 *
 * A cross position is backed by the whole cross wallet of the asset it margins
 * in, or by the pool in Multi-Assets mode, and every other cross position on
 * that collateral moves it: their unrealised PnL adds to it and their
 * maintenance margin is spoken for. So:
 *
 *   wallet  the cross wallet, without any isolated margin in it
 *   upnl    the cross PnL of that collateral, every cross position included
 *   others  the other cross positions, as { qty, mark, upnl, tiers }
 *   held    the position this order adds to, as { qty, entry, upnl }, or null
 *
 * The held position's own PnL comes out of `upnl`: once merged, the formula
 * prices the whole position from its blended entry, and its PnL is exactly the
 * distance from there to the price.
 *
 * No answer when any other position's maintenance cannot be worked out, since
 * leaving one out would put the price further away than it is.
 */
export function crossLiquidation({ side, qty, entry, tiers, wallet, upnl = 0, others = [], held = null }) {
  const q = Math.abs(qty)
  if (!(q > 0) || !(entry > 0) || !Number.isFinite(wallet)) return 0
  let size = q
  let at = entry
  // The fee is on this order alone, not on the position it merges into.
  let rest = upnl - q * entry * OPEN_FEE
  if (held) {
    const hq = Math.abs(held.qty)
    if (!(hq > 0) || !(held.entry > 0)) return 0
    size = hq + q
    at = (hq * held.entry + q * entry) / size
    rest -= held.upnl || 0
  }
  for (const o of others) {
    const maint = maintenanceOf(o.tiers, o.qty, o.mark)
    if (!Number.isFinite(maint)) return 0
    rest -= maint
  }
  return liquidationPrice({ side, qty: size, entry: at, wallet, rest, rung: rungFor(tiers, size * at) })
}

/**
 * Where an order the venue is not yet holding a position for would be
 * liquidated, or 0 where there is no honest estimate.
 *
 * One answer for the three places that ask: the ticket, a plan on the chart,
 * and an order resting at the venue. Once the position exists the venue says
 * where it is liquidated and nothing here is consulted.
 *
 * A market whose margin mode the venue has not reported gets nothing: the two
 * modes put the price in very different places, and guessing between them is
 * worse than a dash. So does a market with no ladder, and an order against an
 * open position, which reduces it or turns it around, and neither is the
 * one-way formula.
 *
 * In cross, the collateral behind the order is the quote asset's own cross
 * wallet, and the positions margined in that asset are the ones that lend
 * their PnL and claim their maintenance.
 *
 *   symbol, side, qty, entry, leverage   the order
 *   mode        the venue's margin mode for this market, 'cross' or 'isolated'
 *   balance     the venue's balance, as the wire sends it
 *   positions   that venue's open positions, this market's included
 *   tiersFor    a market's leverage ladder
 *   markFor     a market's funding record, whose mark is the venue's
 *   quoteFor    a market's quote asset
 */
export function orderLiquidation({
  symbol, side, qty, entry, leverage, mode,
  balance, positions = [], tiersFor, markFor, quoteFor,
}) {
  const tiers = tiersFor(symbol)
  if (!tiers) return 0
  const open = positions.find((p) => p.symbol === symbol) || null
  if (open && (open.side === 'buy' ? 'long' : 'short') !== side) return 0

  if (mode === 'isolated') {
    const held = open ? { qty: open.qty, entry: open.entry, wallet: open.iso_wallet || 0 } : null
    return isolatedLiquidation({ side, qty, entry, leverage, tiers, held })
  }
  if (mode !== 'cross') return 0

  // The collateral this market draws on. The wallet is from the polled sheet,
  // the only payload that carries it, so up to one poll behind.
  const quote = quoteFor(symbol)
  const coll = collateralFor(balance, quote, dexOf(symbol))
  if (!coll || !Number.isFinite(coll.crossWallet)) return 0
  // Every cross position on that collateral, at the venue's live mark: their
  // PnL is the cross PnL now, and the others' maintenance is worked out from
  // their own ladders at the same marks. See crossBacking.
  const cross = positions.filter(
    (p) => p.margin_mode === 'cross' && quoteFor(p.symbol) === quote,
  )
  const { upnl, others, heldUpnl } = crossBacking(cross, symbol, markFor, tiersFor)
  const held = open ? { qty: open.qty, entry: open.entry, upnl: heldUpnl } : null
  return crossLiquidation({
    side, qty, entry, tiers, wallet: coll.crossWallet, upnl, others, held,
  })
}

/**
 * Where the ticket's size would be liquidated, on each side, if it went in at
 * market now. The same estimate a plan on the chart gets, see liqEstimate in
 * useTicketState.
 *
 * Worked at an assumed fill for a market order, past the book rather than at
 * the live price, see estimateEntry. The size is still the ticket's money at
 * the live price, which is what the order sends. Null with no size or no
 * price, which the ticket draws as nothing.
 */
export function ticketLiquidation({ sizeUsd, price, quote, inst, venue, symbol, leverage, liqEstimate }) {
  const notional = Number(sizeUsd) || 0
  if (!(notional > 0) || !(price > 0)) return null
  const qty = notional / price
  const at = (side) => estimateEntry({
    mode: 'market', side, price, quote,
    precision: inst?.price_precision || inst?.price_dp,
  })
  return {
    long: liqEstimate(venue, symbol, 'long', qty, at('long'), leverage),
    short: liqEstimate(venue, symbol, 'short', qty, at('short'), leverage),
  }
}

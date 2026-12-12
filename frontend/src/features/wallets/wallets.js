// Other people's Hyperliquid accounts, followed by address.
//
// Hyperliquid publishes every account to anyone who asks: its positions, its
// margin, its value. A trader who posts an address is posting a live view of
// their book. The wallets widget keeps a short list of such addresses and
// reads each one from Hyperliquid, from this tab, the way the account half
// reads the reader's own (see features/account/hyperliquid). Read only: there
// is no key here and nothing is sent anywhere but the public info endpoint.
//
// This file is the list and the reading of one answer, pure, so it can be
// tested without a browser. The polling is useWallets.js, the drawing is
// Wallets.jsx.

import { parseF, positionsOf, unified } from '../account/hyperliquid/decode.js'
import { shortAddress } from '../../shared/lib/format.js'

/** The most addresses kept. Each is one read every POLL_MS, weight 2 each. */
export const MAX_WALLETS = 12

/** The longest name a wallet is given. */
export const MAX_NAME = 32

const ADDRESS = /^0x[0-9a-f]{40}$/

/** An address as it is kept: trimmed, lower case. */
export function normalAddress(s) {
  return String(s || '').trim().toLowerCase()
}

/** Whether `s` is an account address: 0x and forty hex digits. */
export function isAddress(s) {
  return ADDRESS.test(normalAddress(s))
}

/**
 * A stored list made safe to use: anything without a proper address dropped,
 * repeats dropped, names cut to length, no more than MAX_WALLETS. Kept in
 * localStorage and in the account's workspace, both of which an older build
 * or a hand may have written.
 */
export function readWallets(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const w of raw) {
    const address = normalAddress(w?.address)
    if (!isAddress(address) || seen.has(address)) continue
    seen.add(address)
    const name = typeof w.name === 'string' ? w.name.trim().slice(0, MAX_NAME) : ''
    out.push({ address, name, ...(w.folded ? { folded: true } : {}) })
    if (out.length >= MAX_WALLETS) break
  }
  return out
}

/**
 * The list with one more wallet at the end, or the reason it cannot be added:
 * `{ list }` or `{ error }`. The error is a sentence for the form to show.
 */
export function addWallet(list, address, name = '') {
  const a = normalAddress(address)
  if (!a) return { error: 'Paste an address first.' }
  if (!isAddress(a)) return { error: 'That is not a Hyperliquid address. It starts with 0x and has 40 letters and digits after it.' }
  if (list.some((w) => w.address === a)) return { error: 'That wallet is on the list already.' }
  if (list.length >= MAX_WALLETS) return { error: `The list holds ${MAX_WALLETS} wallets. Remove one to add another.` }
  return { list: [...list, { address: a, name: String(name || '').trim().slice(0, MAX_NAME) }] }
}

/** The list without `address`. */
export function removeWallet(list, address) {
  const a = normalAddress(address)
  return list.filter((w) => w.address !== a)
}

/** The list with `address` folded (its positions hidden) or open. */
export function foldWallet(list, address, folded) {
  const a = normalAddress(address)
  return list.map((w) => {
    if (w.address !== a) return w
    const { folded: _, ...rest } = w
    return folded ? { ...rest, folded: true } : rest
  })
}

/** What a wallet is called on screen: its name, or the start and end of its address. */
export function labelOf(w) {
  return w?.name || shortAddress(w?.address)
}

/**
 * One account's answer to clearinghouseState, read for the widget: what the
 * account is worth on the main perpetuals exchange, its profit not yet taken,
 * and each open position with what it is worth and its return on margin,
 * largest first.
 */
export function summarize(state) {
  // The venue's own return on each position, the figure its app shows: the
  // profit over the margin the position was opened with. The margin held now
  // moves with the price, and over it a position deep in a loss read -850%.
  const venueROE = {}
  for (const ap of state?.assetPositions || []) {
    const p = ap?.position
    if (p?.coin && p.returnOnEquity !== undefined) venueROE[`${String(p.coin).toUpperCase()}USDC`] = parseF(p.returnOnEquity)
  }
  const positions = positionsOf(state).map((p) => {
    const value = p.mark ? p.qty * p.mark : p.qty * p.entry
    const roe = p.symbol in venueROE ? venueROE[p.symbol] : p.margin ? p.upnl / p.margin : NaN
    return { ...p, coin: coinOf(p.symbol), long: p.side === 'buy', value, roe }
  })
  positions.sort((a, b) => b.value - a.value)
  const upnl = positions.reduce((s, p) => s + p.upnl, 0)
  const exposure = positions.reduce((s, p) => s + p.value, 0)
  return {
    equity: parseF(state?.marginSummary?.accountValue),
    upnl,
    exposure,
    positions,
    at_ms: state?.time || 0,
  }
}

/**
 * What each spot token is worth in dollars, off spotMetaAndAssetCtxs: the
 * token's market against USDC, at its mid (the mark before there is one).
 * USDC is a dollar. A token with no USDC market is left out, and so is left
 * out of what an account holds.
 *
 * @returns {Map<string, number>}
 */
export function spotPrices(metaAndCtxs) {
  const [meta, ctxs] = Array.isArray(metaAndCtxs) ? metaAndCtxs : []
  const prices = new Map([['USDC', 1]])
  const byIndex = new Map((meta?.tokens || []).map((t) => [t.index, t.name]))
  const ctxOf = new Map((ctxs || []).map((c) => [c.coin, c]))
  for (const pair of meta?.universe || []) {
    const [base, quote] = pair.tokens || []
    if (quote !== 0) continue
    const name = byIndex.get(base)
    const ctx = ctxOf.get(pair.name)
    const px = parseF(ctx?.midPx) || parseF(ctx?.markPx)
    if (name && px > 0 && !prices.has(name)) prices.set(name, px)
  }
  return prices
}

/**
 * What an account holds on spot, from spotClearinghouseState: `{ value, usdc }`,
 * every token it has a price for at that price.
 */
export function spotWorth(spotState, prices) {
  let value = 0
  let usdc = 0
  for (const b of spotState?.balances || []) {
    const total = parseF(b.total)
    if (!(total > 0)) continue
    if (b.coin === 'USDC') usdc = total
    const px = prices?.get(b.coin)
    if (px > 0) value += total * px
  }
  return { value, usdc }
}

/**
 * What Hyperliquid itself says an account is worth: the latest point of the
 * day's account value in its `portfolio` answer, which it keeps live. NaN
 * when the answer has none.
 */
export function totalOf(portfolio) {
  const day = Array.isArray(portfolio) ? portfolio.find(([w]) => w === 'day')?.[1] : null
  const last = day?.accountValueHistory?.at?.(-1)
  return last ? parseF(last[1]) : NaN
}

/**
 * An account's equity and where it is: `{ total, perps, spot, other, unified }`,
 * or null until its spot has been read.
 *
 * The total is Hyperliquid's own (totalOf) rather than a sum made here,
 * because an account is more than its main perps and its spot. Read against
 * Hyperliquid's figure on 2026-12-11, one wallet also held perps on three of
 * the other perp exchanges and 10,000 staked HYPE, $1.57M between them that a
 * sum of the two would have left out. `other` is that remainder: staking,
 * the other exchanges, vaults.
 *
 * On a unified account (and portfolio margin) there is no perps account of
 * its own to show: the spot USDC is the margin, and the profit open on the
 * positions is already in it. Added to the spot it was counted twice, $3.03M
 * on a wallet Hyperliquid puts at $2.03M. `perps` is null there.
 */
export function equityOf(summary, spot) {
  if (!summary || !spot) return null
  const isUnified = unified(spot.mode)
  const perps = isUnified ? null : summary.equity
  const known = (perps || 0) + spot.value
  const total = Number.isFinite(spot.total) && spot.total > 0 ? spot.total : known
  // A remainder worth naming: not the cents two reads a moment apart differ by.
  const rest = total - known
  const other = rest > Math.max(1000, total * 0.005) ? rest : 0
  return { total, perps, spot: spot.value, other, unified: isUnified }
}

// BTCUSDC to BTC, the venue's own name for the market.
function coinOf(symbol) {
  return String(symbol || '').replace(/USDC$/, '')
}

/** A dollar amount in few characters, with its sign where it has one: +$47.1K. */
export function usd(v, signed = false) {
  if (!Number.isFinite(v)) return '-'
  const a = Math.abs(v)
  const sign = v < 0 ? '-' : signed && v > 0 ? '+' : ''
  let body
  if (a >= 1e9) body = `${(a / 1e9).toFixed(2)}B`
  else if (a >= 1e6) body = `${(a / 1e6).toFixed(2)}M`
  else if (a >= 1e4) body = `${(a / 1e3).toFixed(1)}K`
  else body = a.toLocaleString('en-US', { maximumFractionDigits: a >= 100 ? 0 : 2 })
  return `${sign}$${body}`
}

/** A price to six significant digits, the way the venue quotes it. */
export function price(v) {
  if (!Number.isFinite(v) || v === 0) return '-'
  return v.toLocaleString('en-US', { maximumSignificantDigits: 6 })
}

/** A size in the coin, to five significant digits. */
export function size(v) {
  if (!Number.isFinite(v)) return '-'
  return v.toLocaleString('en-US', { maximumSignificantDigits: 5 })
}

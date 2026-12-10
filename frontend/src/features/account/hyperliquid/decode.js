// Hyperliquid's account frames, read the way the daemon reads them.
//
// A port of internal/exchange/hyperliquid/account.go, line for line where it
// can be. The browser reads its own account from Hyperliquid now, see
// stream.js, and what it draws has to be what the daemon would have sent: the
// same orders under the same keys, the same positions, the same headline. So
// the reading is not redesigned here, it is copied, and
// test/hl-golden.test.js holds the two to the same answers on every captured
// frame. Change one and the test says the other has to follow.
//
// Pure: a frame in, facts out, in the exact shapes the daemon put on its
// socket (wireOrder, domain.Position, domain.Fill, domain.VenueBalance), with
// a field left out wherever the Go side's JSON leaves it out.

export const VENUE = 'hyperliquid'
export const SETTLE = 'USDC'

/** One of the venue's string-encoded numbers, zero where it is not one. */
export function parseF(s) {
  if (s === null || s === undefined) return 0
  const t = String(s).trim()
  if (t === '') return 0
  const n = Number(t)
  return Number.isFinite(n) ? n : 0
}

/** BTC to BTCUSDC, xyz:TSLA to XYZ:TSLAUSDC. See hyperliquid.SymbolOf. */
export function symbolOf(coin) {
  return `${String(coin || '').toUpperCase()}${SETTLE}`
}

const sideOf = (s) => (s === 'A' ? 'sell' : 'buy')
const clientID = (cloid) => String(cloid || '').toLowerCase().replace(/^0x/, '')

/**
 * The status an order ends in, or '' for one that does not end it. Every way
 * of cancelling ends in "anceled", every way of refusing in "ejected".
 */
export function finalStatus(status) {
  const s = String(status || '')
  if (s === 'filled') return 'filled'
  if (s.endsWith('anceled') || s.endsWith('ancelled')) return 'canceled'
  if (s.endsWith('ejected')) return 'rejected'
  return ''
}

/** Whether a status is one an order does not come back from. */
export function isDone(status) {
  return status === 'filled' || status === 'canceled' || status === 'rejected' || status === 'expired'
}

// An order as the daemon's wireOrder put it on the socket, from the fields of
// a domain.Order. Zero, empty and false are left out where Go's omitempty
// leaves them out.
function wire(o) {
  const out = { venue: VENUE, symbol: o.symbol, side: o.side, type: o.type || '',
    qty: o.qty, filled_qty: o.filled_qty, status: o.status, at_ms: o.at_ms }
  if (o.venue_order_id) out.venue_order_id = o.venue_order_id
  if (o.coid) out.coid = o.coid
  if (o.purpose) out.purpose = o.purpose
  if (o.price) out.price = o.price
  if (o.trigger_price) out.trigger_price = o.trigger_price
  if (o.reduce_only) out.reduce_only = true
  if (o.close_position) out.close_position = true
  return out
}

/**
 * One order on the open orders list, read the way the REST listing reads it.
 * A trigger order's limit price is only the slippage cap its market order
 * fires with: a stop entry is a stop at its trigger, and a target or stop on
 * a position is that level, sized zero when it closes the whole position.
 */
export function openOrder(o) {
  const orig = parseF(o.origSz)
  const left = parseF(o.sz)
  const d = {
    venue_order_id: String(o.oid), coid: clientID(o.cloid), symbol: symbolOf(o.coin),
    side: sideOf(o.side), type: 'limit', qty: orig, filled_qty: orig - left,
    reduce_only: !!o.reduceOnly, close_position: !!o.isPositionTpsl,
    purpose: 'entry', status: 'open', at_ms: o.timestamp || 0,
  }
  if (d.filled_qty > 0) d.status = 'partial'
  if (!o.isTrigger) {
    d.price = parseF(o.limitPx)
    return wire(d)
  }
  d.trigger_price = parseF(o.triggerPx)
  if (String(o.orderType || '').includes('Market')) d.type = 'market'
  if (!o.reduceOnly && !o.isPositionTpsl) d.type = 'stop'
  else if (String(o.orderType || '').startsWith('Take Profit')) d.purpose = 'tp'
  else d.purpose = 'sl'
  return wire(d)
}

// One entry on orderUpdates, as far as that thin record can say. Prices are
// left out: on a trigger order limitPx is the slippage cap, not the level.
function updated(u, status) {
  const o = u.order || {}
  const orig = parseF(o.origSz)
  return wire({
    venue_order_id: String(o.oid), coid: clientID(o.cloid), symbol: symbolOf(o.coin),
    side: sideOf(o.side), type: '', qty: orig, filled_qty: orig - parseF(o.sz),
    status, at_ms: u.statusTimestamp || 0,
  })
}

/** One fill, its fee the venue's and any builder's together. */
export function fillOf(f) {
  const out = {
    venue_trade_id: String(f.tid), venue: VENUE, symbol: symbolOf(f.coin), side: sideOf(f.side),
    price: parseF(f.px), qty: parseF(f.sz), fee: parseF(f.fee) + parseF(f.builderFee),
    at_ms: f.time || 0,
  }
  out.venue_order_id = String(f.oid)
  const asset = String(f.feeToken || '').toUpperCase()
  if (asset) out.fee_asset = asset
  const pnl = parseF(f.closedPnl)
  if (pnl) out.realized_pnl = pnl
  return out
}

/**
 * What one fill did to the position: the signed size before it (short is
 * below zero) and after. The venue states the size before on every fill, and
 * it is the only way to tell the fill that opened a position from one that
 * added to it. Null for a fill that does not say. Kept apart from fillOf,
 * whose shape is the daemon's.
 */
export function moveOf(f) {
  if (f?.startPosition === undefined || f?.startPosition === null) return null
  const start = parseF(f.startPosition)
  const qty = parseF(f.sz)
  return { symbol: symbolOf(f.coin), at_ms: f.time || 0, start, end: start + (sideOf(f.side) === 'buy' ? qty : -qty) }
}

/**
 * When each position was entered: `held` (symbol to ms) carried forward over
 * `moves` (see moveOf), in any order.
 *
 * Entered is the fill that opened the position from flat, or flipped it to the
 * other side. A fill that adds to it or trims it leaves the time alone, and one
 * that closes it forgets the market. A fill that does not say what it started
 * from is passed over: nothing can be told from it.
 */
export function enteredFrom(held, moves) {
  const next = { ...held }
  const flat = (q) => Math.abs(q) < 1e-12
  const known = moves.filter(Boolean).sort((a, b) => a.at_ms - b.at_ms)
  for (const { symbol, at_ms: at, start, end } of known) {
    if (flat(end)) delete next[symbol]
    else if (flat(start) || Math.sign(start) !== Math.sign(end)) next[symbol] = at
  }
  return next
}

/**
 * The open positions on one exchange's state. The mark is the position's
 * value over its size, the only place the venue states it; isolated margin is
 * the margin in use less its profit, which is what was put in.
 */
export function positionsOf(state) {
  const out = []
  for (const ap of state?.assetPositions || []) {
    const p = ap?.position || {}
    const szi = parseF(p.szi)
    if (szi === 0 || !p.coin) continue
    const size = Math.abs(szi)
    const upnl = parseF(p.unrealizedPnl)
    const used = parseF(p.marginUsed)
    const pos = {
      venue: VENUE, symbol: symbolOf(p.coin), side: szi < 0 ? 'sell' : 'buy',
      qty: size, entry: parseF(p.entryPx), upnl, at_ms: state.time || 0,
    }
    const mark = parseF(p.positionValue) / size
    if (mark) pos.mark = mark
    const lev = Math.trunc(Number(p.leverage?.value) || 0)
    if (lev) pos.leverage = lev
    let margin = used
    if (p.liquidationPx !== null && p.liquidationPx !== undefined) {
      const liq = parseF(p.liquidationPx)
      if (liq) pos.liq = liq
    }
    const kind = String(p.leverage?.type || '').toLowerCase()
    if (kind === 'isolated') {
      pos.margin_mode = 'isolated'
      margin = used - upnl
      if (margin) pos.iso_wallet = margin
    } else if (kind === 'cross') {
      pos.margin_mode = 'cross'
    }
    if (margin) pos.margin = margin
    out.push(pos)
  }
  return out
}

/** Whether an account mode backs perpetuals with its spot USDC. */
export function unified(mode) {
  return mode === 'unifiedAccount' || mode === 'portfolioMargin'
}

/** One exchange's own headline, before the spot balance is known. */
export function stateBalance(state) {
  const eq = parseF(state?.marginSummary?.accountValue)
  return {
    venue: VENUE, asset: SETTLE, equity: eq,
    free: eq - parseF(state?.marginSummary?.totalMarginUsed), assets: null,
    free_known: true, at_ms: state?.time || 0, dexes: null,
  }
}

/**
 * The account's value and what a new order can draw on, over every
 * exchange's state keyed by name, '' for the main list. See
 * hyperliquid.HeadlineAll: on a unified account the spot USDC backs every
 * exchange at once; on a manual one each exchange is a purse of its own.
 */
export function headlineAll(perps, spotUSDC, isUnified) {
  const names = Object.keys(perps).sort()
  let used = 0
  let upnl = 0
  let sum = 0
  let at = 0
  for (const d of names) {
    const st = perps[d]
    used += parseF(st?.marginSummary?.totalMarginUsed)
    sum += parseF(st?.marginSummary?.accountValue)
    for (const p of st?.assetPositions || []) upnl += parseF(p?.position?.unrealizedPnl)
    if ((st?.time || 0) > at) at = st.time
  }
  if (isUnified) {
    const eq = spotUSDC + upnl
    const free = Math.max(eq - used, 0)
    return {
      venue: VENUE, asset: SETTLE, equity: eq, free, free_known: true,
      assets: [{ asset: SETTLE, free, used, total: eq }],
      dexes: names.map((d) => ({ dex: d, equity: eq, free })),
      shared: true, at_ms: at,
    }
  }
  const dexes = names.map((d) => {
    const eq = parseF(perps[d]?.marginSummary?.accountValue)
    return { dex: d, equity: eq, free: Math.max(eq - parseF(perps[d]?.marginSummary?.totalMarginUsed), 0) }
  })
  const main = perps[''] || {}
  const free = Math.max(parseF(main.marginSummary?.accountValue) - parseF(main.marginSummary?.totalMarginUsed), 0)
  return {
    venue: VENUE, asset: SETTLE, equity: sum, free, free_known: true,
    assets: [{ asset: SETTLE, free, used, total: sum }],
    dexes, at_ms: at,
  }
}

/** A refusal frame from the venue, which the socket reports as an error. */
export class Refused extends Error {}

/**
 * What one account frame said. Pure: a parsed frame in, facts out.
 *
 * {ack, snapshot, changed, dex, fills, moves, orders, openOrdersSeen, openOrders,
 * spotSeen, spotUSDC, state}. Throws Refused on the venue's error frame.
 */
export function decodeAccount(frame) {
  const f = typeof frame === 'string' ? JSON.parse(frame) : frame
  const out = {
    ack: false, snapshot: false, changed: false, dex: '', fills: [], moves: [], orders: [],
    openOrdersSeen: false, openOrders: [], spotSeen: false, spotUSDC: 0, state: null,
  }
  const data = f?.data
  switch (f?.channel) {
    case 'subscriptionResponse':
    case 'pong':
      out.ack = true
      return out
    case 'error':
      throw new Refused(`hyperliquid refused: ${typeof data === 'string' ? data : JSON.stringify(data)}`)
    case 'userFills': {
      const fills = data?.fills || []
      out.snapshot = !!data?.isSnapshot
      out.changed = !out.snapshot && fills.length > 0
      out.fills = fills.map(fillOf)
      out.moves = fills.map(moveOf).filter(Boolean)
      return out
    }
    case 'clearinghouseState':
      out.dex = data?.dex || ''
      out.state = data?.clearinghouseState || {}
      return out
    case 'openOrders':
      out.dex = data?.dex || ''
      out.openOrdersSeen = true
      out.openOrders = (data?.orders || []).map(openOrder)
      return out
    case 'spotState':
      out.spotSeen = true
      for (const b of data?.spotState?.balances || []) {
        if (b.coin === SETTLE) out.spotUSDC = parseF(b.total)
      }
      return out
    case 'orderUpdates': {
      const list = Array.isArray(data) ? data : []
      out.changed = list.length > 0
      // A modify replaces the order: the old id is cancelled and a new one
      // opens under the same client id, in the same frame. That cancel is not
      // the order ending; the replacement is passed on instead, open.
      const opened = new Set()
      const ended = new Set()
      for (const u of list) {
        const c = u?.order?.cloid
        if (!c) continue
        if (u.status === 'open') opened.add(c)
        else if (finalStatus(u.status) === 'canceled') ended.add(c)
      }
      for (const u of list) {
        const c = u?.order?.cloid
        if (c && opened.has(c) && ended.has(c)) {
          if (u.status === 'open') out.orders.push(updated(u, 'open'))
          continue
        }
        const st = finalStatus(u?.status)
        if (st) out.orders.push(updated(u, st))
      }
      return out
    }
    default:
      return out
  }
}

/** The frames that subscribe one account, with each builder exchange's own. */
export function subscriptions(user, dexes = ['']) {
  const subs = [
    { type: 'userFills', user },
    { type: 'clearinghouseState', user },
    { type: 'orderUpdates', user },
    { type: 'openOrders', user },
    { type: 'spotState', user },
  ]
  for (const d of dexes) {
    if (!d) continue
    subs.push({ type: 'clearinghouseState', user, dex: d }, { type: 'openOrders', user, dex: d })
  }
  return subs.map((subscription) => JSON.stringify({ method: 'subscribe', subscription }))
}

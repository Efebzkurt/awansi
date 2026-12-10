// The dev server's `?as=demo` (see previewAs in session.js): the terminal as a
// signed-in trader with a funded account, open positions and resting orders,
// none of them real, so the account half of the screen can be looked at and
// changed without opening a trade.
//
// Nothing here reaches the daemon with a token. The reads the account half
// makes are answered in the browser from the fixtures below, and every write is
// refused in the browser with the same shape of error the daemon sends, so what
// a press shows is the terminal's own refusal path rather than a special one.
// Public market data still comes from the daemon, and the made-up positions are
// priced off it: entries a few percent from the live price, so the chart draws
// them where they belong and the pnl moves with the real market.
//
// The production build never reaches this file's callers; previewAs answers
// empty there and the whole branch is dropped with the rest of DEV.

const VENUE = 'hyperliquid'

const USER = { id: '00000000-0000-0000-0000-00000000de30' }

// What the account holds, as offsets from the live price so it stays on the
// chart whatever the market has done since this was written. `at` is the
// entry relative to the last price: 0.985 is an entry one and a half percent
// below it.
const POSITIONS = [
  { symbol: 'BTCUSDC', side: 'buy', qty: 0.15, at: 0.985, leverage: 10, mode: 'cross', tp: 1.04, sl: 0.97 },
  { symbol: 'ETHUSDC', side: 'sell', qty: 2.5, at: 1.02, leverage: 5, mode: 'isolated', tp: 0.94 },
  { symbol: 'SOLUSDC', side: 'buy', qty: 40, at: 1.015, leverage: 3, mode: 'cross', sl: 0.95 },
]

// Entries resting on the book, not yet filled.
const RESTING = [
  { symbol: 'BTCUSDC', side: 'buy', type: 'limit', qty: 0.05, at: 0.96 },
  { symbol: 'HYPEUSDC', side: 'buy', type: 'limit', qty: 30, at: 0.93 },
  { symbol: 'ETHUSDC', side: 'sell', type: 'stop', qty: 1, at: 0.95 },
]

const EQUITY = 12480.55

/** The path of a request, whatever form its address was written in. */
function pathOf(url) {
  return new URL(url, location.origin).pathname
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// Every account read the terminal makes, answered for the demo account. What
// the screen draws from the live stream (positions, orders, the balance) comes
// from demoFrames instead, and the two history tabs from history() below.
// Each reader is handed the request's query, which only the history uses.
const READS = {
  '/api/me': () => ({
    authed: true, accounts: true, default: VENUE, venue: VENUE,
    user: USER,
  }),
  '/api/exchanges': () => ({
    connected: [{
      venue: VENUE, status: 'ok', key_last4: 'de30',
      permissions: { can_read: true, can_trade: true, can_withdraw: false,
        address: '0x000000000000000000000000000000000000de30' },
      verified_at: Date.now(),
    }],
    supported: [VENUE],
    selected: VENUE,
  }),
  '/api/balances': () => ({ balances: [balance()] }),
  '/api/orders': () => ({ orders: [] }),
  '/api/orders/resting': () => ({ venue: VENUE, resting: [] }),
  '/api/positions': () => ({ positions: [] }),
  '/api/leverage': () => ({ limits: {}, tiers: {} }),
  '/api/margin-types': () => ({ modes: {}, leverages: {} }),
  '/api/workspace': () => ({ workspace: null }),
  '/api/history/orders': (q) => history('orders', q),
  '/api/history/trades': (q) => history('trades', q),
  '/api/history/positions': (q) => positionHistory(q),
  '/api/history/positions/chart': (q) => positionChart(q),
  '/api/portfolio': () => portfolio(Date.now(), EQUITY),
}

/**
 * Answer one request the way the daemon would for the demo account.
 *
 * A read in the table is answered here; any other read goes to the daemon,
 * which is public market data. Every write is
 * refused here and never sent.
 */
export async function demoFetch(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase()
  const path = pathOf(url)
  if (method !== 'GET') {
    return json({ error: 'Demo mode: nothing was sent to the exchange' }, 403)
  }
  const read = READS[path]
  if (read) {
    const body = await read(new URL(url, location.origin).searchParams)
    return body instanceof Response ? body : json(body)
  }
  return fetch(url, opts)
}

function balance() {
  const used = 3120.4
  return {
    venue: VENUE, asset: 'USDC', equity: EQUITY, free: EQUITY - used, free_known: true,
    assets: [{ asset: 'USDC', free: EQUITY - used, used, total: EQUITY }],
    at_ms: Date.now(),
  }
}

async function lastPrices() {
  try {
    const r = await fetch(`/api/tickers?venue=${VENUE}`)
    if (!r.ok) return {}
    const j = await r.json()
    const out = {}
    for (const t of j.tickers || []) if (t.last > 0) out[t.symbol] = t.last
    return out
  } catch {
    return {}
  }
}

// The sizes a price is quoted to, near enough for a fixture: five significant
// figures, as Hyperliquid prices are.
const px = (n) => Number(n.toPrecision(5))

/**
 * The private stream's frames for the demo account, as useAccount folds them.
 *
 * Built against the live price at the moment it is asked, and a market with no
 * price is left out rather than drawn at a made-up one.
 */
export async function demoFrames() {
  const last = await lastPrices()
  const now = Date.now()
  const frames = [
    { t: 'account', venue: VENUE, account: { venue: VENUE, connected: true, stale: false, age_ms: 0, resyncs: 0 } },
    { t: 'balance', venue: VENUE, balance: balance() },
  ]
  let n = 0
  const id = () => String(900000000 + ++n)
  const leg = (o) => ({
    venue: VENUE, type: 'market', filled_qty: 0, status: 'open', reduce_only: true, at_ms: now, ...o,
  })

  for (const p of POSITIONS) {
    const mark = last[p.symbol]
    if (!mark) continue
    const entry = px(mark * p.at)
    const long = p.side === 'buy'
    const notional = p.qty * entry
    const margin = notional / p.leverage
    const position = {
      venue: VENUE, symbol: p.symbol, side: p.side, qty: p.qty, entry, mark,
      leverage: p.leverage, upnl: (mark - entry) * p.qty * (long ? 1 : -1),
      liq: px(entry * (long ? 1 - 0.9 / p.leverage : 1 + 0.9 / p.leverage)),
      margin, margin_mode: p.mode, at_ms: now - 3 * 3600e3,
    }
    if (p.mode === 'isolated') position.iso_wallet = margin
    frames.push({ t: 'position', venue: VENUE, position })
    const close = long ? 'sell' : 'buy'
    if (p.tp) {
      const order = leg({ venue_order_id: id(), symbol: p.symbol, purpose: 'tp', side: close, qty: p.qty, trigger_price: px(mark * p.tp) })
      frames.push({ t: 'order', venue: VENUE, order })
    }
    if (p.sl) {
      const order = leg({ venue_order_id: id(), symbol: p.symbol, purpose: 'sl', side: close, qty: p.qty, trigger_price: px(mark * p.sl) })
      frames.push({ t: 'order', venue: VENUE, order })
    }
  }

  for (const o of RESTING) {
    const mark = last[o.symbol]
    if (!mark) continue
    const level = px(mark * o.at)
    const order = {
      venue_order_id: id(), venue: VENUE, symbol: o.symbol, purpose: 'entry', side: o.side,
      type: o.type, qty: o.qty, filled_qty: 0, status: 'open', at_ms: now - 40 * 60e3,
      ...(o.type === 'stop' ? { trigger_price: level } : { price: level }),
    }
    frames.push({ t: 'order', venue: VENUE, order })
  }

  return frames
}

// A week of the account's past, as offsets from the live price like the
// positions above. `h` is how many hours ago, `at` the price relative to now.
// The ones marked held opened the demo's own positions above. Orders cover each type and outcome the tab has words for; the trades are
// what the filled ones did, opening and closing in pairs so the realised pnl
// column has both signs in it.
const PAST_ORDERS = [
  { h: 2, symbol: 'BTCUSDC', side: 'buy', type: 'Limit', at: 0.985, qty: 0.15, status: 'filled', held: true },
  { h: 2, symbol: 'BTCUSDC', side: 'sell', type: 'Take Profit Market', at: 1.04, qty: 0.15, status: 'open', trigger: true, reduce: true, held: true },
  { h: 3, symbol: 'ETHUSDC', side: 'sell', type: 'Market', at: 1.02, qty: 2.5, status: 'filled', held: true },
  { h: 5, symbol: 'SOLUSDC', side: 'buy', type: 'Market', at: 1.015, qty: 40, status: 'filled', held: true },
  { h: 9, symbol: 'HYPEUSDC', side: 'buy', type: 'Limit', at: 0.97, qty: 30, status: 'canceled', filled: 12 },
  { h: 14, symbol: 'BTCUSDC', side: 'sell', type: 'Stop Market', at: 0.982, qty: 0.08, status: 'triggered', trigger: true, reduce: true },
  { h: 15, symbol: 'BTCUSDC', side: 'buy', type: 'Market', at: 0.99, qty: 0.08, status: 'filled' },
  { h: 22, symbol: 'DOGEUSDC', side: 'buy', type: 'Limit', at: 0.95, qty: 40, status: 'minTradeNtlRejected' },
  { h: 30, symbol: 'ETHUSDC', side: 'buy', type: 'Take Profit Market', at: 0.96, qty: 1.2, status: 'triggered', trigger: true, reduce: true },
  { h: 31, symbol: 'ETHUSDC', side: 'sell', type: 'Limit', at: 1.01, qty: 1.2, status: 'filled' },
  { h: 44, symbol: 'SOLUSDC', side: 'sell', type: 'Limit', at: 1.06, qty: 25, status: 'canceled' },
  { h: 60, symbol: 'HYPEUSDC', side: 'sell', type: 'Market', at: 1.03, qty: 50, status: 'filled', reduce: true },
  { h: 75, symbol: 'HYPEUSDC', side: 'buy', type: 'Limit', at: 0.98, qty: 50, status: 'filled' },
  { h: 96, symbol: 'BTCUSDC', side: 'buy', type: 'Stop Market', at: 1.01, qty: 0.05, status: 'canceled', trigger: true },
  { h: 120, symbol: 'SOLUSDC', side: 'sell', type: 'Stop Market', at: 0.97, qty: 30, status: 'triggered', trigger: true, reduce: true },
  { h: 140, symbol: 'SOLUSDC', side: 'buy', type: 'Limit', at: 1.0, qty: 30, status: 'filled' },
]

// What each filled or triggered order above did: whether it opened or closed,
// and where a close is, the entry it closed against.
const DIRS = { buy: ['Open Long', 'Close Short'], sell: ['Open Short', 'Close Long'] }

const str = (n) => String(Number(n.toPrecision(6)))

/**
 * The position history the demo's trades make, by the daemon's rule: one
 * position per market, from flat back to flat. See hyperliquid_positions.go.
 * Built from the same trades the trade history lists, so the two tabs agree,
 * with a little funding paid for each hour a position was held.
 *
 * `trades` may be handed in, so a caller that also wants the fills reads the
 * same list: each read stamps its trades from the clock again, and two reads
 * a few milliseconds apart do not agree on when a fill was.
 */
async function positionHistory(q, given = null) {
  const from = Number(q.get('from')) || 0
  const to = Number(q.get('to')) || Infinity
  const symbol = q.get('symbol') || ''
  const trades = given || (await history('trades', new URLSearchParams())).rows
  const open = {}
  const done = []
  for (const t of [...trades].sort((a, b) => a.at_ms - b.at_ms)) {
    const qty = Number(t.qty)
    const px = Number(t.price)
    const fee = Number(t.commission)
    if (t.dir.startsWith('Open')) {
      const p = open[t.symbol] || (open[t.symbol] = {
        symbol: t.symbol, side: t.dir.endsWith('Long') ? 'long' : 'short', opened: t.at_ms,
        size: 0, openQty: 0, openNotional: 0, closeQty: 0, closeNotional: 0, pnl: 0, fees: 0, max: 0, fills: 0,
      })
      p.size += qty; p.openQty += qty; p.openNotional += qty * px; p.fees += fee; p.fills++
      p.max = Math.max(p.max, p.size)
      continue
    }
    const p = open[t.symbol]
    if (!p) continue
    p.size -= qty; p.closeQty += qty; p.closeNotional += qty * px; p.fees += fee; p.fills++
    p.pnl += Number(t.realized_pnl)
    if (p.size <= 1e-9) {
      p.closed = t.at_ms
      p.id = t.id
      done.push(p)
      delete open[t.symbol]
    }
  }
  const rows = done.map((p) => {
    const entry = p.openNotional / p.openQty
    const hours = Math.floor((p.closed - p.opened) / 3600e3)
    const funding = -entry * p.openQty * 0.00001 * hours
    return {
      venue: VENUE, id: p.id, symbol: p.symbol, side: p.side,
      opened_ms: p.opened, closed_ms: p.closed,
      entry_price: str(entry), close_price: str(p.closeNotional / p.closeQty),
      closed_qty: str(p.closeQty), max_qty: str(p.max),
      closing_pnl: p.pnl.toFixed(4), fees: p.fees.toFixed(4), funding: funding.toFixed(4),
      realized_pnl: (p.pnl - p.fees + funding).toFixed(4), fills: p.fills,
    }
  })
  const symbols = [...new Set(rows.map((r) => r.symbol))].sort()
  const shown = rows
    .filter((r) => r.closed_ms >= from && r.closed_ms <= to && (!symbol || r.symbol === symbol))
    .sort((a, b) => b.closed_ms - a.closed_ms)
  return { rows: shown, notices: [], symbols, covered: { from_ms: from, to_ms: Math.min(to, Date.now()) } }
}

// The candle sizes the daemon chooses from, smallest first, as
// chartIntervals in internal/account/position_chart.go.
const CHART_SIZES = [
  ['1m', 60e3], ['3m', 180e3], ['5m', 300e3], ['15m', 900e3], ['30m', 1800e3],
  ['1h', 3600e3], ['2h', 7200e3], ['4h', 14400e3], ['12h', 43200e3], ['1d', 86400e3],
]

/**
 * The chart under one of the demo's closed positions, in the daemon's shape.
 *
 * The window and candle size are chosen by the daemon's rule. The candles are
 * made up: the demo's fills are priced off today's price rather than the
 * market's at the time, so the real candles would not pass through them. A
 * path is drawn through the fills instead, the same for the same position
 * every time it is opened.
 */
async function positionChart(q) {
  const id = q.get('id')
  const symbol = q.get('symbol') || ''
  const { rows: trades } = await history('trades', new URLSearchParams())
  const { rows } = await positionHistory(new URLSearchParams({ symbol }), trades)
  const p = rows.find((r) => r.id === id)
  if (!p) return json({ error: 'That position is not in your history.' }, 404)
  const fills = trades
    .filter((t) => t.symbol === symbol && t.at_ms >= p.opened_ms && t.at_ms <= p.closed_ms)
    .sort((a, b) => a.at_ms - b.at_ms)
    .map((t) => ({ at_ms: t.at_ms, side: t.side, price: t.price, qty: t.qty }))
  const now = Date.now()
  let size = CHART_SIZES[CHART_SIZES.length - 1]
  for (const s of CHART_SIZES) {
    if (Math.floor((p.closed_ms - p.opened_ms) / s[1]) + 1 <= 120) { size = s; break }
  }
  const [interval, step] = size
  const held = Math.floor((p.closed_ms - p.opened_ms) / step) + 1
  const pad = Math.max(15, Math.floor(held / 4)) * step
  const from = Math.floor((p.opened_ms - pad) / step) * step
  const to = Math.min(Math.floor((p.closed_ms + pad) / step) * step, Math.floor(now / step) * step)
  return {
    symbol, side: p.side, interval, step_ms: step, from_ms: from, to_ms: to,
    opened_ms: p.opened_ms, closed_ms: p.closed_ms,
    entry_price: p.entry_price, close_price: p.close_price,
    bars: madeUpBars(from, to, step, fills, Number(id) || 1), fills, kept: false,
  }
}

/** Candles from `from` to `to` whose path passes through every fill. */
function madeUpBars(from, to, step, fills, seed) {
  let x = seed % 2147483647 || 1
  const rand = () => { x = (x * 16807) % 2147483647; return x / 2147483647 - 0.5 }
  const first = Number(fills[0]?.price) || 100
  const last = Number(fills.at(-1)?.price) || first
  const anchors = [
    [from, first * (1 + rand() * 0.01)],
    ...fills.map((f) => [f.at_ms, Number(f.price)]),
    [to + step, last * (1 + rand() * 0.01)],
  ]
  const at = (t) => {
    for (let i = 1; i < anchors.length; i++) {
      const [t1, p1] = anchors[i]
      const [t0, p0] = anchors[i - 1]
      if (t <= t1) return t1 === t0 ? p1 : p0 + ((p1 - p0) * (t - t0)) / (t1 - t0)
    }
    return anchors.at(-1)[1]
  }
  const bars = []
  let prev = at(from)
  for (let t = from; t <= to; t += step) {
    const base = at(t + step)
    const close = base * (1 + rand() * 0.003)
    let high = Math.max(prev, close) * (1 + Math.abs(rand()) * 0.002)
    let low = Math.min(prev, close) * (1 - Math.abs(rand()) * 0.002)
    for (const f of fills) {
      if (f.at_ms >= t && f.at_ms < t + step) {
        high = Math.max(high, Number(f.price))
        low = Math.min(low, Number(f.price))
      }
    }
    bars.push({ t, o: px(prev), h: px(high), l: px(low), c: px(close), v: Math.round(50 + Math.abs(rand()) * 400) })
    prev = close
  }
  return bars
}

async function history(kind, q) {
  const last = await lastPrices()
  const now = Date.now()
  const symbol = q.get('symbol') || ''
  const from = Number(q.get('from')) || 0
  const to = Number(q.get('to')) || Infinity
  const rows = []
  PAST_ORDERS.forEach((o, i) => {
    const mark = last[o.symbol]
    if (!mark || (symbol && symbol !== o.symbol)) return
    const t = now - o.h * 3600e3
    if (t < from || t > to) return
    const price = px(mark * o.at)
    const id = String(910000000 + i)
    const done = o.status === 'filled' || o.status === 'triggered'
    const executed = done ? o.qty : (o.filled || 0)
    if (kind === 'orders') {
      rows.push({
        venue: VENUE, kind: 'order', id, symbol: o.symbol, side: o.side,
        type: o.type === 'Market' ? 'Limit' : o.type,
        time_in_force: o.type === 'Market' ? 'FrontendMarket' : 'Gtc',
        price: o.trigger || o.type === 'Market' ? '0' : str(price),
        avg_price: executed ? str(price) : '0',
        trigger_price: o.trigger ? str(price) : '0',
        orig_qty: str(o.qty), executed_qty: str(executed), cum_quote: str(executed * price),
        status: o.status, reduce_only: !!o.reduce, close_position: !!(o.reduce && o.trigger),
        created_ms: t, updated_ms: t + 60e3,
        ...(o.status === 'triggered' ? { actual_order_id: id } : {}),
      })
      return
    }
    if (!executed) return
    const closing = !!o.reduce
    const dir = DIRS[o.side][closing ? 1 : 0]
    // A close realises against an entry a little away from it: a stop's entry
    // is on the side the market moved away from, so it loses, and every other
    // close's is on the side that makes it a win. Closing a long sells, so its
    // winning entry is below the price; closing a short buys, above it.
    const move = o.type === 'Stop Market' ? -0.012 : 0.015
    const entry = o.side === 'sell' ? price * (1 - move) : price * (1 + move)
    const pnl = closing ? (price - entry) * executed * (o.side === 'sell' ? 1 : -1) : 0
    const fee = executed * price * (o.type === 'Limit' ? 0.00015 : 0.00045)
    rows.push({
      venue: VENUE, id: String(920000000 + i), order_id: id, symbol: o.symbol, side: o.side,
      price: str(price), qty: str(executed), quote_qty: str(executed * price),
      commission: str(fee), commission_asset: 'USDC', realized_pnl: str(pnl),
      maker: o.type === 'Limit', at_ms: t + 30e3, dir,
    })
  })
  // The span the rows are complete for, as the daemon vouches for one.
  return { rows, covered: { from_ms: from, to_ms: Math.min(to, now) } }
}

// The profile's profit history: what the account made each day for four
// months, ending at EQUITY now. Hyperliquid works the real one out, see
// internal/exchange/hyperliquid/portfolio.go; this is the same shape, the four
// windows each with a value and a profit series of [ms, "amount"] pairs, more
// finely spaced the shorter the window, as Hyperliquid spaces them.
//
// Each day's result comes from its date, not from Math.random, so a reload
// draws the same chart and the same calendar. About one day in five is flat,
// a day nothing was traded, and the rest lean to a gain without all being one.
const PORTFOLIO_DAYS = 120

const frac = (x) => x - Math.floor(x)

function dayResult(start) {
  const seed = Math.round(start / 86400e3)
  if (frac(Math.sin(seed * 78.233) * 43758.5453) < 0.2) return 0
  const r = frac(Math.sin(seed * 12.9898) * 43758.5453)
  return Math.round((r - 0.4) * 320 * 100) / 100
}

/**
 * The demo account's portfolio, as /api/portfolio answers it.
 *
 * Local midnights mark the days, because the calendar reads them that way, so
 * each square shows exactly one day's result.
 *
 * @param {number} [now]
 * @param {number} [equity] what the account is worth now
 */
export function portfolio(now = Date.now(), equity = EQUITY) {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const starts = []
  for (let i = PORTFOLIO_DAYS; i >= -1; i--) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    starts.push(d.getTime())
  }
  // What had been made by the start of each day.
  const before = [0]
  for (let i = 0; i < starts.length - 1; i++) before.push(before[i] + dayResult(starts[i]))

  // Within a day the result arrives along a curve with the market's jitter on
  // it, a fresh step every quarter hour, the way a real account's readings
  // jump between samples rather than glide. Keyed on the quarter hour, not
  // Math.random, so a reload draws the same line, and zero at both ends of the
  // day so it closes on its total.
  const jitter = (t) => {
    const q = Math.floor(t / (15 * 60e3))
    return frac(Math.sin(q * 91.3458) * 47453.5453) - 0.5
  }
  const pnlAt = (t) => {
    let i = starts.length - 2
    while (i > 0 && starts[i] > t) i--
    const f = (t - starts[i]) / (starts[i + 1] - starts[i])
    const ease = f - Math.sin(2 * Math.PI * f) / (2 * Math.PI)
    const wiggle = Math.sin(Math.PI * f) * (14 * Math.sin(9 * f + i) + 26 * jitter(t))
    return before[i] + dayResult(starts[i]) * ease + wiggle
  }
  const made = pnlAt(now)
  const sample = (from, step) => {
    const value = []
    const pnl = []
    for (let t = from; t < now; t += step) {
      value.push([Math.round(t), (equity - made + pnlAt(t)).toFixed(2)])
      pnl.push([Math.round(t), pnlAt(t).toFixed(2)])
    }
    value.push([now, equity.toFixed(2)])
    pnl.push([now, made.toFixed(2)])
    return { value, pnl }
  }
  return {
    day: sample(now - 86400e3, 15 * 60e3),
    week: sample(now - 7 * 86400e3, 3600e3),
    month: sample(now - 30 * 86400e3, 4 * 3600e3),
    all: sample(starts[0], 86400e3),
  }
}

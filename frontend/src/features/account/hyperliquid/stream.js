// The Hyperliquid account, read from Hyperliquid by this tab.
//
// The daemon used to hold this socket and forward what it said. Hyperliquid
// allows one IP ten streamed accounts, and every user on the box shared the
// box's IP: the eleventh person to open the terminal got their account polled
// instead, and the polling came out of the same IP's 1200 weight a minute that
// every order is sent from. Hyperliquid publishes any account to anyone who
// asks, so the tab asks, from its own IP. The daemon still holds the key and
// sends every order; it only says where to read, see the account_source frame.
//
// What comes out is exactly what the daemon's socket used to carry, in the
// same shapes: 'balance', 'position', 'order', 'fill' and 'account' frames,
// read with a port of the daemon's own reading, see decode.js. A port of
// trader/hyperliquid_stream.go is what this file is: the per-exchange
// positions so one exchange's frame cannot close another's, the headline
// waiting for the main state and the spot balance, the open orders passed on
// once per change, an order that has ended kept out of a list a moment behind.
//
// Two things are new. The first open orders list on each connection is marked
// quiet: it is what is already resting, and a tab that connected late must not
// announce it as accepted. And every list is passed on whole as an
// 'open_orders' frame, so an order that ended while the socket was down, whose
// end nobody heard, leaves the screen when the list no longer has it.

import {
  decodeAccount, enteredFrom, headlineAll, isDone, parseF, positionsOf, SETTLE, subscriptions, unified, VENUE,
} from './decode.js'

// How long without a word before the figures are called stale. The socket is
// pinged every thirty seconds and the venue answers, so a quiet account is not
// a silent one.
export const STALE_MS = 90_000
// How often a ping goes out, and how often the state is said.
const PING_MS = 30_000
const BEAT_MS = 5_000
// How long an order known to have ended is kept out of a list that still has
// it. The list catches up within seconds.
const ENDED_MS = 30_000
// How often the account mode is asked again. It changes only when somebody
// switches it on the venue's own site.
const MODE_MS = 10 * 60_000
// The reconnect backoff.
const RETRY_FIRST_MS = 1_000
const RETRY_MAX_MS = 30_000

/**
 * Open the account and keep it open until close() is called.
 *
 * `source` is the daemon's account_source frame: {venue, address, info_url,
 * ws_url, dexes}. `emit` takes each frame as the daemon used to send it.
 * `WS`, `post` and the timers are parameters so a test can play the venue.
 */
export function openAccount(source, emit, {
  WS = globalThis.WebSocket,
  post = defaultPost,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  every = (fn, ms) => setInterval(fn, ms),
  stopEvery = (id) => clearInterval(id),
} = {}) {
  const venue = source.venue || VENUE
  const user = source.address
  const dexes = source.dexes?.length ? source.dexes : ['']

  let ws = null
  let closed = false
  let retryMS = RETRY_FIRST_MS
  let retryTimer = null
  let liveAt = 0
  let resyncs = 0

  // Per exchange, '' for the main list: its last state, the positions it
  // listed, whether its open orders have been listed on this connection, and
  // what of that list was passed on.
  let states = {}
  let held = {}
  let listed = {}
  let sent = {}
  const ended = new Map()
  let spot = { usdc: 0, known: false }
  // When each position was entered, by symbol, told from the fills: the
  // replay on subscribe and every live one after it. See enteredFrom.
  let entered = {}
  let mode = { value: '', at: 0 }

  const say = (m) => emit({ venue, ...m })
  const sayPosition = (p) => {
    const at = entered[p.symbol]
    say({ t: 'position', symbol: p.symbol, position: at ? { ...p, entered_ms: at } : p })
  }
  const alive = () => { liveAt = now() }

  const state = () => {
    const age = liveAt ? now() - liveAt : 0
    const open = ws && ws.readyState === 1
    const fresh = open && age <= STALE_MS
    return { venue, connected: !!fresh, stale: !fresh, age_ms: age, resyncs }
  }

  // The headline, once there is something true to say: the main exchange's
  // state and the spot balance. Either alone is a different number from the
  // one the venue's own ticket shows.
  const sayBalance = () => {
    if (!states[''] || !spot.known) return
    say({ t: 'balance', balance: headlineAll(states, spot.usdc, unified(mode.value)) })
  }

  const noteEnded = (oid) => {
    const t = now()
    for (const [k, at] of ended) if (t - at > ENDED_MS) ended.delete(k)
    ended.set(oid, t)
  }
  const stillLive = (o) => {
    const at = ended.get(o.venue_order_id)
    return at === undefined || now() - at > ENDED_MS
  }

  const readMode = async () => {
    try {
      const got = await post(source.info_url, { type: 'userAbstraction', user })
      if (typeof got === 'string' && got !== mode.value) {
        mode = { value: got, at: now() }
        sayBalance()
      } else {
        mode = { ...mode, at: now() }
      }
    } catch {
      // The last answer stands, and with none the account reads as manual,
      // which understates rather than overstates.
    }
  }

  const onFrame = (raw) => {
    let fr
    try {
      fr = decodeAccount(raw)
    } catch (err) {
      say({ t: 'account', account: { ...state(), note: String(err?.message || err) } })
      return
    }
    alive()
    if (fr.ack) return

    if (!fr.snapshot) {
      for (const f of fr.fills) say({ t: 'fill', symbol: f.symbol, fill: f })
    }
    // The fills can land before or after the state that lists the position,
    // so a change in when one was entered is said again on what is held.
    if (fr.moves.length) {
      const next = enteredFrom(entered, fr.moves)
      const moved = JSON.stringify(next) !== JSON.stringify(entered)
      entered = next
      if (moved) for (const st of Object.values(states)) for (const p of positionsOf(st)) sayPosition(p)
    }
    for (const o of fr.orders) {
      if (isDone(o.status)) noteEnded(o.venue_order_id)
      say({ t: 'order', symbol: o.symbol, order: o })
    }
    if (fr.openOrdersSeen) {
      const first = !listed[fr.dex]
      listed[fr.dex] = true
      const live = fr.openOrders.filter(stillLive)
      const was = sent[fr.dex] || {}
      const next = {}
      for (const o of live) {
        const key = JSON.stringify(o)
        next[o.venue_order_id] = key
        if (was[o.venue_order_id] !== key) {
          say({ t: 'order', symbol: o.symbol, order: o, quiet: first })
        }
      }
      sent[fr.dex] = next
      say({ t: 'open_orders', dex: fr.dex, ids: live.map((o) => o.venue_order_id), first })
    }
    if (fr.spotSeen) {
      spot = { usdc: fr.spotUSDC, known: true }
      sayBalance()
    }
    if (fr.state) {
      states = { ...states, [fr.dex]: fr.state }
      sayBalance()
      const now_ = {}
      for (const p of positionsOf(fr.state)) {
        now_[p.symbol] = true
        sayPosition(p)
      }
      // A position this exchange's last frame listed and this one does not
      // has closed.
      for (const sym of Object.keys(held[fr.dex] || {})) {
        if (!now_[sym]) say({ t: 'position', symbol: sym, position: { venue, symbol: sym, qty: 0 } })
      }
      held = { ...held, [fr.dex]: now_ }
    }
  }

  const connect = () => {
    if (closed) return
    let sock
    try {
      sock = new WS(source.ws_url)
    } catch {
      retry()
      return
    }
    ws = sock
    // Each connection starts knowing nothing: what it is told first is what
    // is already there.
    listed = {}
    sent = {}
    sock.onopen = () => {
      retryMS = RETRY_FIRST_MS
      alive()
      for (const f of subscriptions(user, dexes)) sock.send(f)
      say({ t: 'account', account: state() })
    }
    sock.onmessage = (ev) => onFrame(typeof ev.data === 'string' ? ev.data : String(ev.data))
    sock.onclose = () => {
      if (ws !== sock) return
      ws = null
      say({ t: 'account', account: state() })
      retry()
    }
    sock.onerror = () => {
      try { sock.close() } catch { /* already closing */ }
    }
  }

  const retry = () => {
    if (closed || retryTimer) return
    resyncs++
    const wait = retryMS * (0.75 + Math.random() * 0.5)
    retryMS = Math.min(retryMS * 2, RETRY_MAX_MS)
    retryTimer = setTimer(() => { retryTimer = null; connect() }, wait)
  }

  const ping = every(() => {
    if (ws && ws.readyState === 1) {
      try { ws.send('{"method":"ping"}') } catch { /* the close handler retries */ }
    }
  }, PING_MS)
  const beat = every(() => {
    say({ t: 'account', account: state() })
    if (now() - mode.at > MODE_MS) readMode()
  }, BEAT_MS)

  readMode()
  connect()

  return {
    close() {
      closed = true
      stopEvery(ping)
      stopEvery(beat)
      if (retryTimer) clearTimer(retryTimer)
      const s = ws
      ws = null
      if (s) {
        try { s.close() } catch { /* already closed */ }
      }
    },
    // What the socket has said lately, for the fallback's decision.
    live: () => !!ws && ws.readyState === 1 && now() - liveAt <= STALE_MS,
  }
}

// A read from the venue's REST endpoint, from this tab. Weight on the tab's
// own IP, not the daemon's.
async function defaultPost(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`hyperliquid answered ${r.status}`)
  return r.json()
}

/**
 * The balance and positions read once over REST, for a tab whose socket
 * cannot connect: Hyperliquid's own reads, from this tab, in the frames the
 * socket would have sent. Open orders come from the venue's listing too.
 */
export async function readOnce(source, emit, post = defaultPost) {
  const venue = source.venue || VENUE
  const user = source.address
  const dexes = source.dexes?.length ? source.dexes : ['']
  const ask = (body) => post(source.info_url, body)
  const [modeRaw, spotRaw, ...rest] = await Promise.all([
    ask({ type: 'userAbstraction', user }).catch(() => ''),
    ask({ type: 'spotClearinghouseState', user }),
    ...dexes.map((d) => ask(d ? { type: 'clearinghouseState', user, dex: d } : { type: 'clearinghouseState', user })),
    ...dexes.map((d) => ask(d ? { type: 'frontendOpenOrders', user, dex: d } : { type: 'frontendOpenOrders', user })),
  ])
  const states = {}
  dexes.forEach((d, i) => { states[d] = rest[i] })
  let usdc = 0
  for (const b of spotRaw?.balances || []) if (b.coin === SETTLE) usdc = parseF(b.total)
  emit({ venue, t: 'balance', balance: headlineAll(states, usdc, unified(modeRaw)) })
  for (const d of dexes) {
    for (const p of positionsOf(states[d])) emit({ venue, t: 'position', symbol: p.symbol, position: p })
  }
  dexes.forEach((d, i) => {
    const list = rest[dexes.length + i] || []
    const orders = decodeAccount({ channel: 'openOrders', data: { dex: d, orders: list } }).openOrders
    for (const o of orders) emit({ venue, t: 'order', symbol: o.symbol, order: o, quiet: true })
    emit({ venue, t: 'open_orders', dex: d, ids: orders.map((o) => o.venue_order_id), first: false })
  })
  return { states, usdc }
}

// The terminal's connection to its own server.
//
// A websocket rather than the EventSource this replaces, because the browser
// now has things to say: which markets it is showing, at which timeframes, and
// the orders it wants sent. EventSource is one-directional, and the
// workaround, a POST alongside the stream, means two transports with two
// failure modes describing one session.
//
// Reconnect is hand-rolled for the same reason it was before: a server that is
// simply not running is the common case during development, and the behaviour
// that matters is coming back without a reload.

import { useCallback, useEffect, useRef, useState } from 'react'

export interface Level { p: number; s: number }

export interface Quote {
  symbol: string
  bid: number
  bid_qty: number
  ask: number
  ask_qty: number
  at_ms: number
}

export interface Status {
  connected: boolean
  stale: boolean
  gap: boolean
  age_ms: number
  book_ready: boolean
  resyncs: number
  server_ms: number
  note?: string
}

export interface WireBar {
  t: number; o: number; h: number; l: number
  c: number; v: number; q: number; n: number; partial: boolean
}

/** An order as the exchange reports it. */
export interface WireOrder {
  id?: string
  venue_order_id?: string
  coid?: string
  venue: string
  symbol: string
  purpose?: 'entry' | 'tp' | 'sl' | 'close'
  side: 'buy' | 'sell'
  type: 'market' | 'limit'
  price?: number
  trigger_price?: number
  qty: number
  filled_qty: number
  avg_price?: number
  reduce_only?: boolean
  /** Closes whatever is open when it triggers, and so carries a qty of 0. */
  close_position?: boolean
  /**
   * 'unknown' is not a venue state. It means the request went out and no answer
   * came back, so the order may or may not be resting, it is reconciled, and
   * never resent automatically.
   */
  status: 'submitting' | 'open' | 'partial' | 'filled' | 'canceled' | 'rejected'
    | 'expired' | 'unknown'
  reject_reason?: string
  at_ms: number
}

export interface WireFill {
  venue_trade_id: string
  venue_order_id?: string
  venue: string
  symbol: string
  side: 'buy' | 'sell'
  price: number
  qty: number
  fee: number
  fee_asset?: string
  realized_pnl?: number
  at_ms: number
}

export interface WirePosition {
  venue: string
  symbol: string
  side: 'buy' | 'sell'
  qty: number
  entry: number
  mark?: number
  leverage?: number
  upnl: number
  liq?: number
  margin?: number
  at_ms: number
}

export interface WireAssetBalance {
  asset: string
  free: number
  used: number
  total: number
}

export interface WireBalance {
  venue: string
  asset: string
  equity: number
  free: number
  /**
   * Every collateral asset the venue reported, or null where no sheet has been
   * read yet.
   *
   * The null matters as much as the contents. An empty array is a venue that
   * answered about an empty account, which draws a zero, and a null is a venue
   * that has not answered, which draws a dash. An asset missing from a sheet
   * that did arrive holds nothing, because a venue does not list a currency the
   * account has never touched.
   */
  assets: WireAssetBalance[] | null
  /** Whether `free` came from this frame at all. See VenueBalance.CarryForward. */
  free_known?: boolean
  stale?: boolean
  error?: string
  at_ms: number
  /**
   * Each of the venue's sub-exchanges as its own purse, the main list under
   * ''. On a manual Hyperliquid account an xyz order draws on xyz's. Null
   * where the split has not been read.
   */
  dexes?: { dex: string, equity: number, free: number }[] | null
  /** Every sub-exchange draws on one balance, as on a unified account. */
  shared?: boolean
}

/**
 * How the private stream is doing.
 *
 * Carried because the absence of the exchange is itself information: a terminal
 * that confirms fills from the venue has to be able to say when it has not
 * heard from the venue, rather than showing a stale position as current.
 */
export interface WireAccount {
  venue: string
  connected: boolean
  stale: boolean
  age_ms: number
  resyncs: number
  note?: string
}

export interface ServerMsg {
  t: 'hello' | 'snapshot' | 'candle' | 'book' | 'quote' | 'status' | 'error'
    | 'pong' | 'tickers' | 'funding' | 'marks'
    // The trades widget's prints, oldest first. See features/market/tape.js.
    | 'trades'
    // The account half. Every one of these originates in something the exchange
    // said, never in something the chart drew.
    | 'order' | 'fill' | 'position' | 'balance' | 'account' | 'auth'
  error?: string
  venue?: string
  symbol?: string
  interval?: string
  bar?: WireBar
  final?: boolean
  quote?: Quote
  bids?: Level[]
  asks?: Level[]
  status?: Status
  /** The watchlist's live rows, four times a second. */
  tickers?: { symbol: string; last: number; change: number; change_pct: number }[]
  trades?: { seq: number; price: number; qty: number; side: 'buy' | 'sell'; at_ms: number }[]

  order?: WireOrder
  fill?: WireFill
  position?: WirePosition
  balance?: WireBalance
  account?: WireAccount
  auth?: { authed: boolean; email?: string; venue?: string }
}

const RETRY_MS = 1500

// The three numbers a silent socket is judged against.
//
// A websocket does not tell you when it dies. A server killed mid-flight, a
// laptop resuming from sleep, a network that changed underneath the tab: in all
// of them the browser holds a socket in OPEN that will never deliver another
// frame and will never fire onclose. Nothing here noticed. `online` stayed
// true, the corner of the terminal said Live, the last price sat there looking
// like a price, and the only way to find out was to compare it against the
// exchange in another tab.
//
// That is the worst failure this product can have, a number that is wrong
// while claiming to be right, so the socket is now assumed dead unless it
// keeps proving otherwise.
//
// PING_MS is how often the browser speaks. The server answers every ping with a
// pong, so a healthy connection can never be quiet for longer than this plus a
// round trip, whatever the market is doing. Quiet markets used to be
// indistinguishable from a dead socket for exactly this reason.
//
// SILENT_STALE_MS is when the terminal stops calling itself live. Two missed
// pings: one can be lost to a hiccup, two is a pattern.
//
// SILENT_DEAD_MS is when it stops believing the socket at all and opens
// another. Deliberately not much larger: a reconnect costs a snapshot per pane
// and nothing else, and a wrong price costs a trade.
const PING_MS = 5000
const SILENT_STALE_MS = 12_000
const SILENT_DEAD_MS = 20_000

// The same judgement for a tab nobody is looking at, on a longer fuse.
//
// Browsers throttle timers in a background tab to about once a minute, so the
// heartbeat cannot be relied on to have gone out, but frames do not stop
// coming in, because a websocket is not a timer. Silence still means something
// here; it just cannot be measured to the second, so replacing the socket waits
// until no reading of the browser scheduler could explain the quiet.
//
// A hidden tab is judged rather than exempted. The terminal is a thing people
// leave open on a second monitor and come back to, and a socket that died while
// they were away has to have reconnected by the time they look, not start
// reconnecting because they looked.
const HIDDEN_DEAD_MS = 120_000

/** Where the server is. Same origin in production; Vite proxies it in dev. */
function wsURL(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${location.host}/ws`
}

export interface Connection {
  /** True once the socket is open. Not whether the *venue* feed is healthy. */
  online: boolean
  /**
   * How long the socket has been silent, in milliseconds, once that silence is
   * long enough to mean something. Zero while frames are arriving.
   *
   * Separate from the venue status the server sends, because they fail
   * differently and only one of them can be reported by the party at fault: a
   * quiet exchange is something the server can describe, and a socket that
   * stopped delivering is something only the browser can notice.
   */
  silentMs: number
  send: (msg: object) => void
}

/**
 * Subscribe to the server.
 *
 * `onMessage` is held in a ref rather than a dependency, so a handler that
 * closes over changing state does not tear the socket down and rebuild it.
 * The feed pushes at ~15 Hz; a socket rebuilt on every render would spend its
 * life reconnecting and would drop whatever arrived in the gap. This is the
 * same hazard the chart's wheel listener has, and the same fix.
 */
export function useTerminal(onMessage: (m: ServerMsg) => void): Connection {
  const [online, setOnline] = useState(false)
  // How quiet it has been, and since when. The ref is the clock the watchdog
  // reads; the state is only what the corner of the screen is allowed to say,
  // and it changes at most once a second rather than on every frame.
  const [silentMs, setSilentMs] = useState(0)
  const silentRef = useRef(0)
  const lastRx = useRef(0)
  const sockRef = useRef<WebSocket | null>(null)
  // Reconnect this instant, rather than whenever the retry timer is allowed to
  // run. Set by the connect effect below and called by the watchdog, which is
  // the half of this file that knows a tab has come back.
  const reconnectNow = useRef<() => void>(() => {})
  const handler = useRef(onMessage)
  handler.current = onMessage
  useEffect(() => {
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined

    const open = () => {
      if (closed) return
      const ws = new WebSocket(wsURL())
      sockRef.current = ws

      ws.onopen = () => {
        setOnline(true)
        // The silence is measured from the moment there is something to be
        // silent on. Left at zero, a socket that opens into a quiet second
        // would be declared dead by a watchdog reading a clock from before it
        // existed.
        lastRx.current = Date.now()
        setSilentMs(0)
        // No frame to send first: the daemon knows whose terminal this is
        // from the upgrade itself, and says so in its hello.
      }

      ws.onmessage = (ev) => {
        // Every frame is proof of life, including one that will not parse and
        // including a pong nothing reads: what is being measured is whether
        // this socket still carries anything at all.
        lastRx.current = Date.now()
        // Cleared here rather than at the next tick, so a connection that comes
        // back is called live in the round trip it takes to prove it rather
        // than up to five seconds later. The ref is what keeps this from being
        // a setState on every frame at fifteen a second.
        if (silentRef.current) {
          silentRef.current = 0
          setSilentMs(0)
        }
        let msg: ServerMsg
        try {
          msg = JSON.parse(ev.data)
        } catch {
          return // a frame we cannot parse is not worth tearing the socket down
        }
        handler.current(msg)
      }

      const reopen = () => {
        setOnline(false)
        silentRef.current = 0
        setSilentMs(0)
        sockRef.current = null
        if (!closed) retry = setTimeout(open, RETRY_MS)
      }
      ws.onclose = reopen
      // onerror fires before onclose; letting onclose do the work keeps one
      // reconnect path rather than two that can both schedule a retry.
      ws.onerror = () => ws.close()
    }

    reconnectNow.current = () => {
      if (closed || sockRef.current) return
      if (retry) clearTimeout(retry)
      open()
    }

    open()

    return () => {
      closed = true
      if (retry) clearTimeout(retry)
      const ws = sockRef.current
      sockRef.current = null
      if (ws) {
        ws.onclose = null
        ws.close()
      }
    }
  }, [])

  // The heartbeat, and the watchdog reading it.
  //
  // One interval does both because they are one idea: speak, then check that
  // something came back. The ping costs two frames every five seconds and buys
  // the guarantee the rest of this depends on, that silence means a fault
  // rather than a quiet market.
  //
  // A hidden tab is not judged. Browsers throttle timers in background tabs to
  // once a minute or worse, so the ping stops going out and the silence that
  // follows is the browser's doing rather than the socket's; declaring the
  // connection dead there would reconnect every tab the moment somebody came
  // back to it. The clock is reset on the way back in instead, which gives the
  // real answer one heartbeat later.
  useEffect(() => {
    const tick = () => {
      const ws = sockRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) return
      const quiet = Date.now() - lastRx.current

      try {
        ws.send(JSON.stringify({ t: 'ping' }))
      } catch {
        // A send that throws on an OPEN socket is a socket that is not open.
        // The close below is what turns that into a reconnect.
      }

      // Measured and reported whether or not anybody is looking.
      //
      // An earlier version of this said nothing while the tab was hidden, on
      // the grounds that there is no screen to say it on. That was wrong twice
      // over: the state is what the screen reads when it comes back, so
      // suppressing it meant a tab returned to still said Live for a moment
      // over prices that had stopped, and it hid the very case this was
      // written for, which is a socket dying while the tab is in the
      // background, exactly where nobody would catch it by eye.
      const shown = quiet >= SILENT_STALE_MS ? quiet : 0
      silentRef.current = shown
      setSilentMs(shown)

      // The one thing that is softer out of sight: how long the silence has to
      // run before the socket is replaced. Background timers are throttled to
      // about once a minute, so the heartbeat above may not have gone out for
      // most of that quiet, and twenty seconds would replace a perfectly good
      // socket on nothing more than the browser's own scheduling.
      const dead = document.hidden ? HIDDEN_DEAD_MS : SILENT_DEAD_MS
      if (quiet >= dead) {
        // Closing is the repair. onclose is the one reconnect path, so this
        // hands a half-dead socket to the same code that handles a server
        // going away cleanly, rather than inventing a second one.
        ws.close()
      }
    }

    // Coming back to the tab. It asks rather than assumes.
    //
    // The first version reset the clock here, which meant a tab returned to
    // after an hour asleep said Live over whatever price it had when it went
    // away, the exact lie this file exists to prevent, moved to the one
    // moment somebody is definitely reading the screen. So the silence stands
    // as measured, a ping goes out immediately, and the answer to that ping is
    // what clears it, a round trip later.
    const wake = () => {
      if (document.hidden) return
      // Nothing to measure and something to fix: the retry that would have
      // reopened this socket is a setTimeout, and a hidden tab runs those about
      // once a minute. A tab that lost its connection while nobody was looking
      // would otherwise sit disconnected for up to that long after somebody
      // came back to it, which is the same stale screen as the bug this file
      // is about, arrived at from the other direction.
      if (!sockRef.current) {
        reconnectNow.current()
        return
      }
      tick()
    }

    const t = setInterval(tick, PING_MS)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [])

  // Built once. It reads the socket through the ref, so it has nothing to be
  // rebuilt for, and useSeries lists it as a dependency of the effects that
  // send the panes, the watchlist, the marks and the depth step: rebuilt on
  // every render, each of those went to the server about nineteen times a
  // second on a live book. A reconnect still resends them, through online.
  const send = useCallback((msg: object) => {
    const ws = sockRef.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
  }, [])

  return { online, silentMs, send }
}

/**
 * Closed candles for a chart to draw before its first live frame.
 *
 * `endMS` is how the chart pages backwards: the open time of the oldest bar it
 * already holds, asking the venue for what came before it. Left out, the answer
 * ends at the present, which is what a chart wants the first time.
 */
export async function fetchCandles(
  tf: string, limit = 1000, symbol = 'BTCUSDC', venue = '', endMS = 0,
): Promise<{ bars: WireBar[]; step_ms: number; symbol: string; venue: string }> {
  const q = new URLSearchParams({ tf, symbol, limit: String(limit) })
  if (endMS > 0) q.set('end', String(endMS))
  // Omitted rather than defaulted, so a signed-in user with an exchange
  // selected gets that one from the server without the browser having to know
  // which it is.
  if (venue) q.set('venue', venue)
  const r = await fetch(`/api/candles?${q}`)
  if (!r.ok) {
    const body = await r.text().catch(() => '')
    throw new Error(`candles ${symbol} ${tf}: ${r.status} ${body.slice(0, 200)}`)
  }
  return r.json()
}

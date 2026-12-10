// The socket has to notice when it has stopped being a socket.
//
// This is the regression test for the worst bug this terminal has had: a
// websocket that died without closing, a killed server, a slept laptop, a
// network that moved, left the browser holding a connection in OPEN that
// would never deliver another frame. `online` stayed true, the corner of the
// screen said Live, and the last price sat there looking like a price. The
// panes with REST history behind them showed candles that had stopped moving;
// the range pane, whose bars exist only in the daemon's aggregator and only
// arrive over that socket, showed nothing at all.
//
// So the rule under test is: silence is a fault. The browser speaks every five
// seconds, and a connection that answers nothing for twelve is not called live,
// and one that answers nothing for twenty is replaced.

import { cleanup, renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTerminal } from '../src/features/market/ws.ts'

// The smallest websocket that can be dead.
//
// Real ones cannot be made to die quietly on demand, which is the entire
// difficulty of the bug: nothing in the browser reports it. Here it is one
// method call.
class FakeSocket {
  static made = []
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 3

  constructor(url) {
    this.url = url
    // Real sockets are CONNECTING until the handshake finishes, and the
    // watchdog leaves those alone. A fake that claimed OPEN from the
    // constructor made a reconnect look like a ping-and-close loop.
    this.readyState = FakeSocket.CONNECTING
    this.sent = []
    this.onopen = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
    FakeSocket.made.push(this)
  }

  send(raw) { this.sent.push(raw) }

  close() {
    this.readyState = FakeSocket.CLOSED
    this.onclose?.()
  }

  /** A frame arriving, which is the only proof of life there is. */
  deliver(obj = { t: 'pong' }) {
    this.onmessage?.({ data: JSON.stringify(obj) })
  }

  /** Dying the way that used to go unnoticed: no close, no error, no frames. */
  goQuiet() { /* deliberately nothing */ }

  get pings() { return this.sent.filter((s) => JSON.parse(s).t === 'ping').length }
}

const live = () => FakeSocket.made[FakeSocket.made.length - 1]

// Opening is async inside the hook, it awaits a token before its first send,
// so the fake's onopen is driven inside act and the microtasks are allowed
// to settle before anything is asserted.
async function openSocket() {
  await act(async () => {
    live().readyState = FakeSocket.OPEN
    live().onopen?.()
  })
}

// Whether the tab is on screen, which the watchdog refuses to judge a hidden
// one by. jsdom answers "prerender" to that question, meaning hidden, so every
// test here has to say which it means, and the default is the case the
// feature exists for: somebody sitting in front of the terminal.
let hidden

describe('the socket watchdog', () => {
  beforeEach(() => {
    FakeSocket.made = []
    globalThis.WebSocket = FakeSocket
    hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    vi.useFakeTimers()
  })

  afterEach(() => {
    // Unmount first, and with real timers back: a hook left mounted keeps its
    // visibilitychange listener, and the next test dispatching that event would
    // wake a socket belonging to the last one.
    cleanup()
    vi.useRealTimers()
    hidden.mockRestore()
    delete globalThis.WebSocket
  })

  it('says nothing is wrong while frames keep arriving', async () => {
    const { result } = renderHook(() => useTerminal(() => {}))
    await openSocket()

    // A minute of a healthy connection, one frame every two seconds.
    for (let i = 0; i < 30; i++) {
      await act(async () => {
        vi.advanceTimersByTime(2000)
        live().deliver({ t: 'quote' })
      })
    }

    expect(result.current.online).toBe(true)
    expect(result.current.silentMs).toBe(0)
    expect(live().readyState).toBe(FakeSocket.OPEN)
    expect(FakeSocket.made).toHaveLength(1)
  })

  it('pings on its own, so a quiet market cannot look like a dead socket', async () => {
    renderHook(() => useTerminal(() => {}))
    await openSocket()

    await act(async () => { vi.advanceTimersByTime(11_000) })

    // Two heartbeats in eleven seconds. Without them the only traffic on a
    // still market is whatever the market does, and a market can do nothing
    // for a minute at four in the morning.
    expect(live().pings).toBeGreaterThanOrEqual(2)
  })

  it('stops calling itself live once the silence is long enough to matter', async () => {
    const { result } = renderHook(() => useTerminal(() => {}))
    await openSocket()
    live().goQuiet()

    // Ticks at five, ten and fifteen seconds: the first two are inside the
    // grace and the third is the one that has something to report.
    await act(async () => { vi.advanceTimersByTime(16_000) })

    expect(result.current.silentMs).toBeGreaterThanOrEqual(12_000)
    // Still open: the terminal has stopped trusting it, not stopped using it.
    // Twelve seconds is a fault worth showing and not yet worth a reconnect.
    expect(live().readyState).toBe(FakeSocket.OPEN)
  })

  it('replaces a socket that has gone quiet for twenty seconds', async () => {
    renderHook(() => useTerminal(() => {}))
    await openSocket()
    const dead = live()
    dead.goQuiet()

    await act(async () => { vi.advanceTimersByTime(21_000) })
    expect(dead.readyState).toBe(FakeSocket.CLOSED)

    // And the close is what the ordinary reconnect path is listening for, so a
    // new socket follows one retry later. This is the half that actually
    // repairs the chart: resubscribing is what brings the range pane's bars
    // back, because nothing else in the browser has a copy of them.
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(FakeSocket.made.length).toBeGreaterThanOrEqual(2)
    expect(live()).not.toBe(dead)
  })

  it('recovers without a reconnect if the frames come back first', async () => {
    const { result } = renderHook(() => useTerminal(() => {}))
    await openSocket()
    live().goQuiet()

    await act(async () => { vi.advanceTimersByTime(16_000) })
    expect(result.current.silentMs).toBeGreaterThan(0)

    await act(async () => {
      live().deliver({ t: 'quote' })
      vi.advanceTimersByTime(5000)
    })

    expect(result.current.silentMs).toBe(0)
    expect(FakeSocket.made).toHaveLength(1)
  })

  it('still replaces a dead socket in a hidden tab, on a longer fuse', async () => {
    hidden.mockReturnValue(true)
    renderHook(() => useTerminal(() => {}))
    await openSocket()
    const dead = live()
    dead.goQuiet()

    // The terminal is a thing people leave open on a second monitor. A socket
    // that died while they were away has to have reconnected by the time they
    // look at it, not start reconnecting because they looked.
    await act(async () => { vi.advanceTimersByTime(121_000) })

    expect(dead.readyState).toBe(FakeSocket.CLOSED)
  })

  it('does not reset the clock when the tab comes back', async () => {
    hidden.mockReturnValue(true)
    const { result } = renderHook(() => useTerminal(() => {}))
    await openSocket()
    live().goQuiet()
    await act(async () => { vi.advanceTimersByTime(15_000) })
    expect(result.current.silentMs).toBeGreaterThanOrEqual(12_000)

    // Coming back asks rather than assumes: the silence stands as measured and
    // is reported at once, and only a frame clears it. Resetting the clock here
    // was the first version of this fix, and it put the lie back in the one
    // moment somebody is definitely reading the screen.
    hidden.mockReturnValue(false)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(result.current.silentMs).toBeGreaterThanOrEqual(12_000)
    expect(live().readyState).toBe(FakeSocket.OPEN)

    // And the answer to the ping that wake sent clears it in a round trip,
    // rather than at the next five-second tick.
    await act(async () => { live().deliver({ t: 'pong' }) })
    expect(result.current.silentMs).toBe(0)
  })

  it('reconnects the moment a hidden tab is looked at again', async () => {
    hidden.mockReturnValue(true)
    renderHook(() => useTerminal(() => {}))
    await openSocket()

    // The socket drops while nobody is watching. The retry that would reopen it
    // is a setTimeout, and a background tab runs those about once a minute.
    await act(async () => { live().close() })
    const dropped = FakeSocket.made.length

    // Coming back must not wait on that timer. A tab that sat disconnected for
    // fifty seconds after somebody looked at it is the same stale screen this
    // whole file is about, reached from the other side.
    hidden.mockReturnValue(false)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })

    expect(FakeSocket.made.length).toBe(dropped + 1)
  })

  it('reports silence in a hidden tab without replacing the socket early', async () => {
    hidden.mockReturnValue(true)
    {
      const { result } = renderHook(() => useTerminal(() => {}))
      await openSocket()
      live().goQuiet()

      // Measured out of sight, so the badge is already honest the moment
      // somebody looks, but not acted on this early, because a background
      // tab throttles the heartbeat and the browser's own scheduling could
      // account for a minute of this quiet.
      await act(async () => { vi.advanceTimersByTime(60_000) })

      expect(result.current.silentMs).toBeGreaterThanOrEqual(12_000)
      expect(live().readyState).toBe(FakeSocket.OPEN)
    }
  })
})

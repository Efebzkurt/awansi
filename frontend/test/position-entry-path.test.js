import { describe, expect, it } from 'vitest'
import { enteredFrom, fillOf, moveOf } from '../src/features/account/hyperliquid/decode.js'
import { openAccount } from '../src/features/account/hyperliquid/stream.js'
import { chartPosition } from '../src/features/account/select.js'
import { paintEntryPath } from '../src/features/chart/engine/paint/entryPath.js'

// The dotted line from the candle a position was entered in to the candle
// forming now, so the chart says where the trade began. Hyperliquid states
// what each fill started from, which is how the opening fill is told apart
// from one that added to the position.

// A Hyperliquid fill as the venue sends it.
const raw = (time, side, sz, start, coin = 'HYPE') => ({
  coin, px: '10', sz: String(sz), side, time, startPosition: String(start),
  tid: time, oid: time, fee: '0', builderFee: '0', closedPnl: '0', feeToken: 'USDC',
})
const fills = (...list) => list.map((f) => moveOf(f))
const HYPE = fillOf(raw(1, 'B', 1, 0)).symbol

describe('when a position was entered', () => {
  it('is the fill that opened it from flat', () => {
    expect(enteredFrom({}, fills(raw(100, 'B', 1, 0)))).toEqual({ [HYPE]: 100 })
  })

  it('stays put when the position is added to or trimmed', () => {
    const got = enteredFrom({}, fills(raw(100, 'B', 1, 0), raw(200, 'B', 1, 1), raw(300, 'A', 0.5, 2)))
    expect(got[HYPE]).toBe(100)
  })

  it('moves to the fill that flipped it to the other side', () => {
    const got = enteredFrom({}, fills(raw(100, 'B', 1, 0), raw(200, 'A', 3, 1)))
    expect(got[HYPE]).toBe(200)
  })

  it('is forgotten when the position closes, and taken from the next opening', () => {
    const closed = enteredFrom({}, fills(raw(100, 'B', 1, 0), raw(200, 'A', 1, 1)))
    expect(HYPE in closed).toBe(false)
    expect(enteredFrom(closed, fills(raw(300, 'A', 2, 0)))[HYPE]).toBe(300)
  })

  it('reads the replay newest first the same as oldest first', () => {
    const list = fills(raw(300, 'B', 1, 1), raw(200, 'A', 1, 1), raw(100, 'B', 1, 0), raw(250, 'B', 1, 0))
    expect(enteredFrom({}, list)[HYPE]).toBe(250)
  })

  it('knows nothing from a fill that does not say what it started from', () => {
    const bare = moveOf({ ...raw(100, 'B', 1, 0), startPosition: undefined })
    expect(bare).toBeNull()
    expect(enteredFrom({}, [bare])).toEqual({})
  })
})

class FakeWS {
  static last = null
  constructor() { this.sent = []; FakeWS.last = this }
  send(f) { this.sent.push(f) }
  close() {}
  open() { this.onopen?.() }
  say(frame) { this.onmessage?.({ data: JSON.stringify(frame) }) }
}

const SOURCE = { venue: 'hyperliquid', address: '0xabc', info_url: 'x', ws_url: 'y', dexes: [''] }
const state = (szi) => ({
  channel: 'clearinghouseState',
  data: { dex: '', user: '0xabc', clearinghouseState: {
    marginSummary: { accountValue: '5', totalMarginUsed: '0' },
    assetPositions: [{ position: { coin: 'HYPE', szi, entryPx: '10', positionValue: '10',
      leverage: { type: 'cross', value: 10 }, marginUsed: '1', unrealizedPnl: '0' } }],
    time: 5 } },
})

function rig() {
  const out = []
  openAccount(SOURCE, (m) => out.push(m), {
    WS: FakeWS, post: async () => 'default', now: () => 1,
    setTimer: () => 0, clearTimer: () => {}, every: () => 0, stopEvery: () => {},
  })
  FakeWS.last.open()
  return { ws: FakeWS.last, positions: () => out.filter((m) => m.t === 'position') }
}

describe('the account stream', () => {
  it('stamps a position with the fill that opened it, whichever frame comes first', () => {
    const { ws, positions } = rig()
    ws.say(state('1'))
    expect(positions().at(-1).position.entered_ms).toBeUndefined()
    ws.say({ channel: 'userFills', data: { isSnapshot: true, user: '0xabc', fills: [raw(100, 'B', 1, 0)] } })
    expect(positions().at(-1).position.entered_ms).toBe(100)
    ws.say(state('1'))
    expect(positions().at(-1).position.entered_ms).toBe(100)
  })

  it('moves the stamp when a live fill flips the position', () => {
    const { ws, positions } = rig()
    ws.say({ channel: 'userFills', data: { isSnapshot: true, user: '0xabc', fills: [raw(100, 'B', 1, 0)] } })
    ws.say({ channel: 'userFills', data: { user: '0xabc', fills: [raw(400, 'A', 2, 1)] } })
    ws.say(state('-1'))
    expect(positions().at(-1).position.entered_ms).toBe(400)
  })
})

describe('the chart position', () => {
  it('carries when it was entered', () => {
    const positions = { [`hyperliquid:${HYPE}`]: { venue: 'hyperliquid', symbol: HYPE, side: 'buy', qty: 1, entry: 10, entered_ms: 100 } }
    expect(chartPosition(positions, {}, 'hyperliquid', HYPE).enteredAt).toBe(100)
  })
})

// A canvas that remembers the dash and the points of every line it strokes.
function canvas() {
  const lines = []
  let path = []
  let dash = []
  const g = new Proxy({
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    setLineDash(d) { dash = d },
    stroke() { lines.push({ path, dash }) },
  }, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: () => true,
  })
  return { g, lines }
}

// Ten one-minute bars from t0 = 0, closing at 100 + i.
const bars = { n: 10, t0: 0, step: 60_000, close: Array.from({ length: 10 }, (_, i) => 100 + i) }
const scene = (position, extra) => ({
  bars, plot: { x: 0, y: 0, w: 700, h: 400 }, bw: 10, firstVisible: 0, lastVisible: 9,
  toX: (i) => i * 10, toY: (p) => 400 - p,
  position: { side: 'long', entry: 103, pending: false, enteredAt: 3 * 60_000 + 5_000, ...position },
  ...extra,
})

describe('the entry path on the chart', () => {
  it('runs dotted from the entry candle at the entry price to the candle forming now', () => {
    const { g, lines } = canvas()
    paintEntryPath(g, scene())
    expect(lines).toHaveLength(1)
    expect(lines[0].dash.length).toBeGreaterThan(0)
    const [from, to] = [lines[0].path[0], lines[0].path.at(-1)]
    expect(from).toEqual([35, 400 - 103])
    expect(to).toEqual([95, 400 - 109])
  })

  it('draws nothing for an order that has not filled, or a position with no known start', () => {
    for (const position of [{ pending: true }, { enteredAt: 0 }]) {
      const { g, lines } = canvas()
      paintEntryPath(g, scene(position))
      expect(lines).toEqual([])
    }
  })

  it('draws nothing when the entry candle is older than the history loaded', () => {
    const { g, lines } = canvas()
    paintEntryPath(g, scene({ enteredAt: -60_000 }))
    expect(lines).toEqual([])
  })

  it('shows and hides with the entry line', () => {
    const shown = canvas()
    paintEntryPath(shown.g, scene({}, { hiddenLevels: new Set(['pos.tp']) }))
    expect(shown.lines).toHaveLength(1)
    const hidden = canvas()
    paintEntryPath(hidden.g, scene({}, { hiddenLevels: new Set(['pos.entry']) }))
    expect(hidden.lines).toEqual([])
  })

  it('draws nothing while the whole path is scrolled out of view', () => {
    const { g, lines } = canvas()
    paintEntryPath(g, scene({ enteredAt: 60_000 }, { firstVisible: 0, lastVisible: 0 }))
    expect(lines).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { openAccount } from '../src/features/account/hyperliquid/stream.js'
import { goneFromList, LIST_GRACE_MS } from '../src/features/account/select.js'

// The tab's own socket to Hyperliquid, played against a fake venue. What comes
// out has to be what the daemon's socket used to carry.

class FakeWS {
  static last = null
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    FakeWS.last = this
  }
  send(f) { this.sent.push(f) }
  close() { this.readyState = 3; this.onclose?.() }
  open() { this.readyState = 1; this.onopen?.() }
  say(frame) { this.onmessage?.({ data: JSON.stringify(frame) }) }
}

const SOURCE = {
  venue: 'hyperliquid', address: '0xabc', info_url: 'https://api.test/info',
  ws_url: 'wss://api.test/ws', dexes: ['', 'xyz'],
}

function rig({ mode = 'default' } = {}) {
  const out = []
  let t = 1_000_000
  const timers = []
  const acct = openAccount(SOURCE, (m) => out.push(m), {
    WS: FakeWS,
    post: async () => mode,
    now: () => t,
    setTimer: (fn) => { timers.push(fn); return timers.length },
    clearTimer: () => {},
    every: () => 0,
    stopEvery: () => {},
  })
  const ws = FakeWS.last
  ws.open()
  return { acct, ws, out, advance: (ms) => { t += ms }, of: (k) => out.filter((m) => m.t === k), timers }
}

const state = (dex, positions, value = '5', used = '0') => ({
  channel: 'clearinghouseState',
  data: { dex, user: '0xabc', clearinghouseState: {
    marginSummary: { accountValue: value, totalMarginUsed: used },
    assetPositions: positions.map(([coin, szi]) => ({ position: { coin, szi, entryPx: '1', positionValue: '1',
      leverage: { type: 'cross', value: 10 }, marginUsed: '0.1', unrealizedPnl: '0' } })),
    time: 5 } },
})
const list = (dex, orders) => ({ channel: 'openOrders', data: { dex, user: '0xabc', orders } })
const resting = (oid, coin = 'HYPE', extra = {}) => ({
  coin, side: 'B', limitPx: '63.33', sz: '0.17', oid, timestamp: 1, isTrigger: false, triggerPx: '0',
  isPositionTpsl: false, reduceOnly: false, orderType: 'Limit', origSz: '0.17', cloid: `0x${String(oid).padStart(32, '0')}`, ...extra,
})

describe('the tab reads its Hyperliquid account', () => {
  it('subscribes the account and each exchange it trades on', () => {
    const { ws } = rig()
    const subs = ws.sent.map((f) => JSON.parse(f).subscription)
    expect(subs.map((s) => s.type + (s.dex ? `@${s.dex}` : ''))).toEqual(
      ['userFills', 'clearinghouseState', 'orderUpdates', 'openOrders', 'spotState',
        'clearinghouseState@xyz', 'openOrders@xyz'])
    expect(subs.every((s) => s.user === '0xabc')).toBe(true)
  })

  it('says the balance only once the main state and the spot USDC are both in', () => {
    const { ws, of } = rig()
    ws.say(state('xyz', []))
    ws.say(state('', [], '5.36'))
    expect(of('balance')).toHaveLength(0)
    ws.say({ channel: 'spotState', data: { spotState: { balances: [{ coin: 'USDC', total: '5.36' }] } } })
    expect(of('balance')).toHaveLength(1)
    expect(of('balance')[0].balance.equity).toBeCloseTo(10.36)
  })

  it('closes a position its own exchange stops listing, and only that exchange\'s', () => {
    const { ws, of } = rig()
    ws.say(state('', [['HYPE', '0.17']]))
    ws.say(state('xyz', [['xyz:TSLA', '0.1']]))
    ws.say(state('xyz', []))
    const closes = of('position').filter((m) => !m.position.qty)
    expect(closes.map((m) => m.symbol)).toEqual(['XYZ:TSLAUSDC'])
  })

  it('marks the first list on a connection quiet, and passes a list on once per change', () => {
    const { ws, of } = rig()
    ws.say(list('', [resting(1)]))
    ws.say(list('', [resting(1)]))
    ws.say(list('', [resting(1), resting(2)]))
    const orders = of('order')
    expect(orders.map((m) => [m.order.venue_order_id, !!m.quiet])).toEqual([['1', true], ['2', false]])
    expect(of('open_orders').map((m) => m.ids)).toEqual([['1'], ['1'], ['1', '2']])
  })

  it('keeps an order that ended out of a list a moment behind', () => {
    const { ws, of } = rig()
    ws.say(list('', [resting(1)]))
    ws.say({ channel: 'orderUpdates', data: [{ order: { coin: 'HYPE', side: 'B', limitPx: '1', sz: '0', oid: 1,
      origSz: '0.17', cloid: '0x1' }, status: 'filled', statusTimestamp: 2 }] })
    ws.say(list('', [resting(1, 'HYPE', { sz: '0.1' })]))
    const last = of('open_orders').at(-1)
    expect(last.ids).toEqual([])
    expect(of('order').map((m) => m.order.status)).toEqual(['open', 'filled'])
  })

  it('passes live fills on and leaves the replay on subscribe alone', () => {
    const { ws, of } = rig()
    const fill = { coin: 'HYPE', px: '63.33', sz: '0.17', side: 'B', time: 1, oid: 9, tid: 1, fee: '0', feeToken: 'USDC', closedPnl: '0' }
    ws.say({ channel: 'userFills', data: { isSnapshot: true, fills: [fill] } })
    ws.say({ channel: 'userFills', data: { fills: [fill] } })
    expect(of('fill')).toHaveLength(1)
  })

  it('reconnects after a drop, and the new connection\'s first list is quiet again', () => {
    const { ws, of, timers } = rig()
    ws.say(list('', [resting(1)]))
    ws.close()
    expect(timers).toHaveLength(1)
    timers[0]()
    const again = FakeWS.last
    expect(again).not.toBe(ws)
    again.open()
    again.say(list('', [resting(1)]))
    expect(of('order').map((m) => !!m.quiet)).toEqual([true, true])
  })

  it('reads a unified account against its spot USDC', async () => {
    const { ws, of } = rig({ mode: 'unifiedAccount' })
    await Promise.resolve()
    await Promise.resolve()
    ws.say(state('', [], '0', '0.1'))
    ws.say({ channel: 'spotState', data: { spotState: { balances: [{ coin: 'USDC', total: '5.36' }] } } })
    expect(of('balance').at(-1).balance.shared).toBe(true)
    expect(of('balance').at(-1).balance.equity).toBeCloseTo(5.36)
  })
})

// An order that ended while the socket was down produces no frame of its own.
// The venue's next list no longer has it, and that is how it leaves.
describe('goneFromList', () => {
  const held = {
    'hyperliquid:1': { venue_order_id: '1', symbol: 'HYPEUSDC' },
    'hyperliquid:2': { venue_order_id: '2', symbol: 'HYPEUSDC' },
    'hyperliquid:3': { venue_order_id: '3', symbol: 'XYZ:TSLAUSDC' },
    'hyperliquid:c-4': { coid: 'c-4', symbol: 'HYPEUSDC' },
  }
  it('takes off what the list does not name, after the grace, on that exchange only', () => {
    const seen = new Map([['hyperliquid:1', 0], ['hyperliquid:2', 0], ['hyperliquid:3', 0], ['hyperliquid:c-4', 0]])
    expect(goneFromList(held, 'hyperliquid', '', ['1'], seen, LIST_GRACE_MS)).toEqual(['hyperliquid:2'])
  })
  it('gives an order it has not held long its grace first', () => {
    const seen = new Map()
    expect(goneFromList(held, 'hyperliquid', '', [], seen, 100)).toEqual([])
    expect(goneFromList(held, 'hyperliquid', '', [], seen, 100 + LIST_GRACE_MS)).toEqual(['hyperliquid:1', 'hyperliquid:2'])
  })
})

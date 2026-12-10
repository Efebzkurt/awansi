import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  decodeAccount, headlineAll, positionsOf, stateBalance, subscriptions,
} from '../src/features/account/hyperliquid/decode.js'

// The browser reads its Hyperliquid account with a port of the daemon's Go
// reading. internal/server/hlgolden_test.go writes what the Go reading makes of
// every captured frame; this reads the same frames with the port and must
// arrive at exactly that. A difference here is the screen and the daemon
// disagreeing about an account.

const dir = join(__dirname, '..', '..', 'internal', 'exchange', 'testdata')
const frames = readFileSync(join(dir, 'hyperliquid__account_frames.jsonl'), 'utf8')
  .split('\n').map((l) => l.trim()).filter(Boolean)
const golden = JSON.parse(readFileSync(join(dir, 'hyperliquid__account_golden.json'), 'utf8'))
const SPOT = 7.152964

// One frame as the Go test records it.
function read(line) {
  const g = { dex: '', fills: [], orders: [], open_orders: [], positions: [] }
  let fr
  try {
    fr = decodeAccount(line)
  } catch {
    return { ...g, error: true }
  }
  if (fr.ack) g.ack = true
  if (fr.snapshot) g.snapshot = true
  if (fr.changed) g.changed = true
  g.dex = fr.dex
  g.fills = fr.fills
  g.orders = fr.orders
  if (fr.openOrdersSeen) g.open_orders_seen = true
  g.open_orders = fr.openOrders
  if (fr.spotSeen) g.spot_seen = true
  if (fr.spotUSDC) g.spot_usdc = fr.spotUSDC
  if (fr.state) {
    g.positions = positionsOf(fr.state)
    g.plain = stateBalance(fr.state)
    g.manual = headlineAll({ [fr.dex]: fr.state }, 0, false)
    g.unified = headlineAll({ [fr.dex]: fr.state }, SPOT, true)
  }
  return g
}

describe('the browser reads a Hyperliquid account as the daemon does', () => {
  it('has a golden reading for every captured frame', () => {
    expect(golden.frames).toHaveLength(frames.length)
  })

  frames.forEach((line, i) => {
    const channel = JSON.parse(line).channel
    it(`frame ${i}, ${channel}`, () => {
      expect(read(line)).toEqual(golden.frames[i])
    })
  })

  it('adds two exchanges up into one headline, manual and unified', () => {
    const states = {}
    for (const line of frames) {
      const fr = decodeAccount(line)
      if (fr.state && (fr.state.assetPositions || []).length) states[fr.dex] = fr.state
    }
    expect(headlineAll(states, 0, false)).toEqual(golden.combined.manual)
    expect(headlineAll(states, SPOT, true)).toEqual(golden.combined.unified)
  })
})

// The subscriptions the daemon used to send, now sent from the browser: the
// account's fills, state, order updates, open orders and spot balance, and a
// builder exchange's state and open orders apart.
describe('the subscriptions', () => {
  it('follow the account, its open orders, its spot USDC and each exchange', () => {
    const subs = subscriptions('0xabc', ['', 'xyz']).map((s) => JSON.parse(s))
    expect(subs.every((s) => s.method === 'subscribe' && s.subscription.user === '0xabc')).toBe(true)
    const types = subs.map((s) => `${s.subscription.type}${s.subscription.dex ? `@${s.subscription.dex}` : ''}`)
    expect(types).toEqual(['userFills', 'clearinghouseState', 'orderUpdates', 'openOrders', 'spotState',
      'clearinghouseState@xyz', 'openOrders@xyz'])
  })
})

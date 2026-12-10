/**
 * What the chart is told to draw for one market.
 *
 * These six functions decide whether a chart shows a position, a resting order,
 * or nothing, and where its target and stop lines go. They are pure, they are
 * about to be moved out of the 813-line hook they currently live at the bottom
 * of, and until now nothing checked them.
 *
 * Written as characterization tests: what they do today, including the parts
 * that look surprising, because a refactor that changes any of it changes what
 * somebody sees on a chart with money on it.
 */
import { describe, it, expect } from 'vitest'
import {
  protectionFor,
  restingEntriesFor,
  restingEntryFor,
  chartPosition,
  positionsFor,
  positionAt,
  seedFromLedger,
  mergeSeeded,
} from '../src/features/account/select.js'

// Orders arrive as a map keyed by id, which is what the hook holds.
const asMap = (list) => Object.fromEntries(list.map((o, i) => [o.id || `k${i}`, o]))

const entry = (over = {}) => ({
  id: 'o1', venue: 'hyperliquid', symbol: 'BTCUSDT', side: 'buy',
  type: 'limit', price: 50000, qty: 0.01, status: 'open',
  purpose: 'entry', at_ms: 1000, ...over,
})

const position = (over = {}) => ({
  venue: 'hyperliquid', symbol: 'BTCUSDT', side: 'buy', qty: 0.01,
  entry: 50000, leverage: 10, upnl: 5, margin: 50, liq: 45000, ...over,
})

// Positions are held keyed by venue and symbol, not as a list: the same symbol
// on two exchanges is two markets at two prices, and the key is what keeps them
// apart.
const held = (...list) => Object.fromEntries(list.map((p) => [`${p.venue}:${p.symbol}`, p]))

describe('protectionFor', () => {
  it('reads the levels off the resting orders rather than off what was sent', () => {
    const orders = asMap([
      { id: 'a', venue: 'hyperliquid', symbol: 'BTCUSDT', purpose: 'tp', trigger_price: 55000 },
      { id: 'b', venue: 'hyperliquid', symbol: 'BTCUSDT', purpose: 'sl', trigger_price: 45000 },
    ])
    expect(protectionFor(orders, 'hyperliquid', 'BTCUSDT')).toEqual({ tp: 55000, sl: 45000 })
  })

  it('falls back to price where a venue reports no trigger', () => {
    const orders = asMap([
      { id: 'a', venue: 'hyperliquid', symbol: 'BTCUSDT', purpose: 'tp', price: 55000 },
    ])
    expect(protectionFor(orders, 'hyperliquid', 'BTCUSDT').tp).toBe(55000)
  })

  it('is per venue and per symbol, because the same symbol on two exchanges is two markets', () => {
    const orders = asMap([
      { id: 'a', venue: 'other', symbol: 'BTCUSDT', purpose: 'tp', trigger_price: 55000 },
      { id: 'b', venue: 'hyperliquid', symbol: 'ETHUSDT', purpose: 'sl', trigger_price: 3000 },
    ])
    expect(protectionFor(orders, 'hyperliquid', 'BTCUSDT')).toEqual({ tp: 0, sl: 0 })
  })

  it('ignores a level of zero, which is a venue saying there is none', () => {
    const orders = asMap([
      { id: 'a', venue: 'hyperliquid', symbol: 'BTCUSDT', purpose: 'sl', trigger_price: 0, price: 0 },
    ])
    expect(protectionFor(orders, 'hyperliquid', 'BTCUSDT').sl).toBe(0)
  })
})

describe('restingEntriesFor', () => {
  it('returns every resting entry, newest first', () => {
    const orders = asMap([
      entry({ id: 'old', at_ms: 1000, price: 49000 }),
      entry({ id: 'new', at_ms: 2000, price: 51000 }),
    ])
    expect(restingEntriesFor(orders, 'hyperliquid', 'BTCUSDT').map((o) => o.id))
      .toEqual(['new', 'old'])
  })

  it('leaves out the protective legs, which are not entries', () => {
    const orders = asMap([entry(), entry({ id: 'tp', purpose: 'tp', at_ms: 2000 })])
    expect(restingEntriesFor(orders, 'hyperliquid', 'BTCUSDT').map((o) => o.id)).toEqual(['o1'])
  })

  it('leaves out reduce-only orders, which close rather than open', () => {
    const orders = asMap([entry({ id: 'exit', reduce_only: true })])
    expect(restingEntriesFor(orders, 'hyperliquid', 'BTCUSDT')).toHaveLength(0)
  })

  it('keeps a partially filled order, which is still resting', () => {
    const orders = asMap([entry({ status: 'partial' })])
    expect(restingEntriesFor(orders, 'hyperliquid', 'BTCUSDT')).toHaveLength(1)
  })

  it('drops anything already finished', () => {
    for (const status of ['filled', 'canceled', 'rejected', 'unknown']) {
      const orders = asMap([entry({ status })])
      expect(restingEntriesFor(orders, 'hyperliquid', 'BTCUSDT'), status).toHaveLength(0)
    }
  })

  it('drops an order that names no price at all, which cannot go on an axis', () => {
    const orders = asMap([entry({ price: 0, trigger_price: 0 })])
    expect(restingEntriesFor(orders, 'hyperliquid', 'BTCUSDT')).toHaveLength(0)
  })
})

describe('restingEntryFor', () => {
  // Which order the drag handles belong to. It used to be whichever the map
  // yielded first, which is insertion order and therefore nothing.
  it('is the newest of them, never an arbitrary one', () => {
    const orders = asMap([
      entry({ id: 'first', at_ms: 1000 }),
      entry({ id: 'second', at_ms: 3000 }),
      entry({ id: 'third', at_ms: 2000 }),
    ])
    expect(restingEntryFor(orders, 'hyperliquid', 'BTCUSDT').id).toBe('second')
  })

  it('is null when nothing rests there', () => {
    expect(restingEntryFor({}, 'hyperliquid', 'BTCUSDT')).toBeNull()
  })

  // Newest-first is the default, not the answer. With three orders on a market
  // it decides for the reader which one the drag handles belong to; a click on
  // a stub says otherwise, and this is where that is honoured.
  const three = () => asMap([
    entry({ id: 'a', venue_order_id: 'V-a', at_ms: 1000 }),
    entry({ id: 'b', venue_order_id: 'V-b', at_ms: 3000 }),
    entry({ id: 'c', venue_order_id: 'V-c', at_ms: 2000 }),
  ])

  it('is the one asked for when a focus names it', () => {
    expect(restingEntryFor(three(), 'hyperliquid', 'BTCUSDT', 'V-a').id).toBe('a')
    expect(restingEntryFor(three(), 'hyperliquid', 'BTCUSDT', 'V-c').id).toBe('c')
  })

  it('matches a focus against the client id too, for an order the venue has not named yet', () => {
    const orders = asMap([
      entry({ id: 'a', coid: 'C-a', at_ms: 1000 }),
      entry({ id: 'b', venue_order_id: 'V-b', at_ms: 3000 }),
    ])
    expect(restingEntryFor(orders, 'hyperliquid', 'BTCUSDT', 'C-a').id).toBe('a')
  })

  // The one that matters. A focus outlives the order it names, filled,
  // cancelled, or left behind on a market nobody is looking at, and a chart
  // that drew no lines because of a stale choice would be hiding the order it
  // does have.
  it('falls back to the newest when the focused order is gone', () => {
    expect(restingEntryFor(three(), 'hyperliquid', 'BTCUSDT', 'V-vanished').id).toBe('b')
    expect(restingEntryFor({}, 'hyperliquid', 'BTCUSDT', 'V-a')).toBeNull()
  })

  it('ignores a focus from another market rather than spanning to it', () => {
    const orders = asMap([
      entry({ id: 'here', venue_order_id: 'V-here', at_ms: 1000 }),
      entry({ id: 'there', venue_order_id: 'V-there', symbol: 'ETHUSDT', at_ms: 3000 }),
    ])
    expect(restingEntryFor(orders, 'hyperliquid', 'BTCUSDT', 'V-there').id).toBe('here')
  })
})

describe('chartPosition', () => {
  it('draws the exchange position where there is one', () => {
    const drawn = chartPosition(held(position()), {}, 'hyperliquid', 'BTCUSDT')
    expect(drawn).toMatchObject({
      side: 'long', entry: 50000, qty: 0.01, pending: false, liq: 45000,
    })
  })

  it('says short for a sell', () => {
    expect(chartPosition(held(position({ side: 'sell' })), {}, 'hyperliquid', 'BTCUSDT').side)
      .toBe('short')
  })

  // The two *Set flags exist precisely to say which levels the exchange is not
  // holding, so the chart can draw those dashed and labelled unsent.
  it('marks proposed levels as not set, and real ones as set', () => {
    const orders = asMap([
      { id: 'sl', venue: 'hyperliquid', symbol: 'BTCUSDT', purpose: 'sl', trigger_price: 45000 },
    ])
    const drawn = chartPosition(held(position()), orders, 'hyperliquid', 'BTCUSDT', { tp: 60000, sl: 40000 })
    expect(drawn.sl).toBe(45000)
    expect(drawn.slSet).toBe(true)
    expect(drawn.tp).toBe(60000)
    expect(drawn.tpSet).toBe(false)
  })

  // A venue can hold protection on the position rather than as orders beside it: a
  // level set at tpslMode Full is a property of the position, so there is no
  // order in the book to find and the exchange reports it on the position
  // frame. Read only from orders, such a stop was invisible here and the
  // chart offered to propose one over the top of a stop the venue was holding.
  it('reads levels the venue holds on the position itself', () => {
    const drawn = chartPosition(
      held(position({ venue: 'other', tp: 60000, sl: 45000 })),
      {}, 'other', 'BTCUSDT', { tp: 99000, sl: 1000 },
    )
    expect(drawn.tp).toBe(60000)
    expect(drawn.sl).toBe(45000)
    // Held by the exchange, so solid rather than dashed. This is the flag the
    // chart draws that difference from.
    expect(drawn.tpSet).toBe(true)
    expect(drawn.slSet).toBe(true)
  })

  // A venue that reports both must not draw the same stop twice, and the order
  // is the one with an id behind it, so it wins.
  it('prefers a resting protective order over the position copy', () => {
    const orders = asMap([
      { id: 'sl', venue: 'other', symbol: 'BTCUSDT', purpose: 'sl', trigger_price: 44000 },
    ])
    const drawn = chartPosition(
      held(position({ venue: 'other', sl: 45000 })), orders, 'other', 'BTCUSDT',
    )
    expect(drawn.sl).toBe(44000)
    expect(drawn.slSet).toBe(true)
  })

  it('still proposes when neither the orders nor the position carry a level', () => {
    const drawn = chartPosition(
      held(position()), {}, 'hyperliquid', 'BTCUSDT', { tp: 60000, sl: 40000 },
    )
    expect(drawn.tp).toBe(60000)
    expect(drawn.tpSet).toBe(false)
    expect(drawn.slSet).toBe(false)
  })

  it('draws a resting order as a pending position when there is no real one', () => {
    const drawn = chartPosition({}, asMap([entry()]), 'hyperliquid', 'BTCUSDT')
    expect(drawn).toMatchObject({ pending: true, entry: 50000, kind: 'limit', side: 'long' })
  })

  it('calls a stop entry a stop, because price has to travel the other way to reach it', () => {
    const orders = asMap([entry({ type: 'stop', price: 0, trigger_price: 52000 })])
    expect(chartPosition({}, orders, 'hyperliquid', 'BTCUSDT')).toMatchObject({
      kind: 'stop', entry: 52000,
    })
  })

  // Legs rest as their own orders, or ride on the entry as a plan off the
  // entry, where only the ledger's copy of the row can report them. Either way
  // they are real at the venue and the chart must draw them the same.
  it('reads a bracket the venue took inline, off the entry row', () => {
    const orders = asMap([entry({ tp: 55000, sl: 45000 })])
    const drawn = chartPosition({}, orders, 'hyperliquid', 'BTCUSDT')
    expect(drawn).toMatchObject({ tp: 55000, sl: 45000, tpSet: true, slSet: true })
  })

  // Live frames carry only the exchange's id, so reading `id` alone left every
  // resting order uncancellable.
  it('takes the venue id when the row has no id of ours', () => {
    const orders = asMap([entry({ id: '', venue_order_id: 'V-9' })])
    expect(chartPosition({}, orders, 'hyperliquid', 'BTCUSDT').orderID).toBe('V-9')
  })

  it('draws nothing on an empty market', () => {
    expect(chartPosition({}, {}, 'hyperliquid', 'BTCUSDT')).toBeNull()
  })
})

describe('positionsFor and positionAt', () => {
  it('select by venue', () => {
    const all = held(position(), position({ venue: 'other', symbol: 'ETHUSDT' }))
    expect(positionsFor(all, 'hyperliquid')).toHaveLength(1)
    expect(positionsFor(all, 'other')[0].symbol).toBe('ETHUSDT')
  })

  it('find one market, and answer nothing rather than throwing when there is none', () => {
    const all = held(position())
    expect(positionAt(all, 'hyperliquid', 'BTCUSDT').entry).toBe(50000)
    expect(positionAt(all, 'hyperliquid', 'ETHUSDT')).toBeFalsy()
    expect(positionAt({}, 'hyperliquid', 'BTCUSDT')).toBeFalsy()
  })
})

describe('seedFromLedger', () => {
  it('keys the way the stream keys, so the two land on each other', () => {
    const { seed } = seedFromLedger([entry({ venue_order_id: 'V-9' })])
    expect(Object.keys(seed)).toEqual(['hyperliquid:V-9'])
  })

  it('falls back to our own id where the venue has not given one', () => {
    const { seed } = seedFromLedger([entry({ venue_order_id: '', coid: 'C-1' })])
    expect(Object.keys(seed)).toEqual(['hyperliquid:C-1'])
  })

  // A target or a stop recorded without the venue's id cannot be matched to
  // anything the venue says, so it would be a second copy of a live one, or a
  // ghost of one the venue has already cancelled. An entry keeps its fallback.
  it('drops a target or a stop that has no exchange id', () => {
    const rows = [
      entry({ purpose: 'sl', venue_order_id: '', coid: 'C-sl' }),
      entry({ purpose: 'tp', venue_order_id: null, coid: 'C-tp' }),
      entry({ purpose: 'sl', venue_order_id: 'A-7', coid: 'C-sl2' }),
      entry({ purpose: 'entry', venue_order_id: '', coid: 'C-e' }),
    ]
    expect(Object.keys(seedFromLedger(rows).seed)).toEqual(['hyperliquid:A-7', 'hyperliquid:C-e'])
  })

  // The ledger holds every order ever placed; this map is only what is resting.
  it('drops everything the venue has finished with', () => {
    const rows = ['filled', 'canceled', 'rejected', 'expired'].map((status, i) =>
      entry({ status, venue_order_id: `V-${i}` }))
    expect(Object.keys(seedFromLedger(rows).seed)).toHaveLength(0)
  })

  // A submitting row has no exchange id yet, so it would key on its client id
  // while the stream's frame for the same order lands beside it rather than on
  // it. Nothing draws one, so seeding it can only produce a duplicate.
  it('drops a submitting order rather than seeding a second entry for it', () => {
    const { seed } = seedFromLedger([entry({ status: 'submitting' })])
    expect(Object.keys(seed)).toHaveLength(0)
  })

  it('keeps a partial, which is still resting', () => {
    const { seed, keys } = seedFromLedger([entry({ status: 'partial', venue_order_id: 'V-2' })])
    expect(Object.keys(seed)).toEqual(['hyperliquid:V-2'])
    expect(keys).toEqual(['hyperliquid:V-2'])
  })

  it('survives a listing that is missing entirely', () => {
    expect(seedFromLedger(undefined).seed).toEqual({})
    expect(seedFromLedger(null).keys).toEqual([])
  })
})

describe('mergeSeeded', () => {
  // The bug this exists for. The stream arrives within a second of connecting
  // and the seed is an HTTP round trip behind it, so by the time the ledger's
  // half lands the venue's view is usually already there. Replacing per map
  // threw the ledger's half away, and a bracket set on a resting order survived
  // being set and vanished on the next reload.
  it('keeps the ledger fields the stream cannot carry', () => {
    const held = { 'hyperliquid:V-1': { venue: 'hyperliquid', venue_order_id: 'V-1', status: 'open', qty: 0.002 } }
    const seed = {
      'hyperliquid:V-1': {
        venue: 'hyperliquid', venue_order_id: 'V-1', status: 'open', qty: 0.002,
        id: 'row-uuid', tp: 76000, sl: 69000,
      },
    }
    const got = mergeSeeded(held, seed)['hyperliquid:V-1']
    expect(got.tp).toBe(76000)
    expect(got.sl).toBe(69000)
    expect(got.id).toBe('row-uuid')
  })

  // ...and the stream stays the authority on what it does carry.
  it('lets the venue win on the fields it owns', () => {
    const held = { 'hyperliquid:V-1': { status: 'partial', filled_qty: 0.001 } }
    const seed = { 'hyperliquid:V-1': { status: 'open', filled_qty: 0, tp: 76000 } }
    const got = mergeSeeded(held, seed)['hyperliquid:V-1']
    expect(got.status).toBe('partial')
    expect(got.filled_qty).toBe(0.001)
    expect(got.tp).toBe(76000)
  })

  it('adds an order the stream has not delivered yet', () => {
    const seed = { 'hyperliquid:V-2': { venue_order_id: 'V-2', tp: 1 } }
    expect(mergeSeeded({}, seed)['hyperliquid:V-2'].tp).toBe(1)
  })

  it('leaves an order the ledger does not know about alone', () => {
    const held = { 'hyperliquid:V-3': { venue_order_id: 'V-3', status: 'open' } }
    expect(mergeSeeded(held, {})).toEqual(held)
  })

  it('does not mutate either side', () => {
    const held = { 'hyperliquid:V-1': { status: 'open' } }
    const seed = { 'hyperliquid:V-1': { status: 'open', tp: 5 } }
    const heldBefore = structuredClone(held)
    const seedBefore = structuredClone(seed)
    mergeSeeded(held, seed)
    expect(held).toEqual(heldBefore)
    expect(seed).toEqual(seedBefore)
  })
})

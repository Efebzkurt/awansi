/**
 * What one frame off the private stream does to what a tab is holding.
 *
 * This is where an order's lifecycle is settled in the browser: which orders
 * are live, which are gone, and which fields the venue is allowed to overwrite.
 * It was a switch of setState updaters inside an 800-line hook and could not be
 * asked anything.
 */
import { describe, it, expect } from 'vitest'
import {
  orderKey,
  orderIsDone,
  applyPosition,
  applyOrder,
  applyAmend,
  findOrderKey,
  applyLevels,
  addFill,
  fillToast,
} from '../src/features/account/reduce.js'

describe('orderKey', () => {
  it('prefers the venue id, which is the only one a frame carries', () => {
    expect(orderKey('hyperliquid', { venue_order_id: 'V-1', coid: 'C-1' })).toBe('hyperliquid:V-1')
  })

  // An order placed here has a client id from the moment it is sent and gains
  // the exchange's a moment later.
  it('falls back to ours before the exchange has answered', () => {
    expect(orderKey('hyperliquid', { coid: 'C-1' })).toBe('hyperliquid:C-1')
  })

  it('is per venue, because two exchanges can hand out the same id', () => {
    const o = { venue_order_id: '77' }
    expect(orderKey('hyperliquid', o)).not.toBe(orderKey('other', o))
  })
})

describe('orderIsDone', () => {
  it('is true for every state the venue is finished with', () => {
    for (const s of ['filled', 'canceled', 'rejected', 'expired']) {
      expect(orderIsDone(s), s).toBe(true)
    }
  })

  // 'unknown' is the one that matters: the request went out and no answer came
  // back, so the order may well be resting. Treating it as finished would take
  // it off the screen while it is live at the exchange.
  it('is false for everything still in play, unknown included', () => {
    for (const s of ['open', 'partial', 'submitting', 'unknown', undefined]) {
      expect(orderIsDone(s), String(s)).toBe(false)
    }
  })
})

describe('applyPosition', () => {
  const pos = (over = {}) => ({ symbol: 'BTCUSDT', qty: 0.01, side: 'buy', at_ms: 1000, ...over })

  it('holds a position under its venue and symbol', () => {
    const got = applyPosition({}, 'hyperliquid', pos())
    expect(Object.keys(got)).toEqual(['hyperliquid:BTCUSDT'])
  })

  // Venues report a close as an update with no size rather than as a removal.
  it('removes a position reported at zero rather than drawing it flat forever', () => {
    const held = applyPosition({}, 'hyperliquid', pos())
    expect(applyPosition(held, 'hyperliquid', pos({ qty: 0 }))).toEqual({})
  })

  it('returns what it was given when there is nothing to remove', () => {
    const held = { 'hyperliquid:ETHUSDT': pos({ symbol: 'ETHUSDT' }) }
    expect(applyPosition(held, 'hyperliquid', pos({ qty: 0 }))).toBe(held)
  })

  // A venue can send the time the position was last updated, so at_ms moves with
  // every tick of the mark. A list ordered by it reshuffles while it is being
  // read, and the row somebody just pressed jumps, because acting on a
  // position is exactly what makes the venue send a fresh frame about it.
  it('keeps the first open time it ever saw, however the venue moves at_ms', () => {
    const first = applyPosition({}, 'hyperliquid', pos({ at_ms: 1000 }))
    const later = applyPosition(first, 'hyperliquid', pos({ at_ms: 9999, qty: 0.02 }))

    expect(later['hyperliquid:BTCUSDT'].opened_ms).toBe(1000)
    expect(later['hyperliquid:BTCUSDT'].qty).toBe(0.02)
  })

  // A venue that stamps nothing still has to sort somewhere, so the moment it
  // first appeared here is the answer.
  it('uses now when the venue gave no timestamp', () => {
    const got = applyPosition({}, 'hyperliquid', pos({ at_ms: 0 }), 4242)
    expect(got['hyperliquid:BTCUSDT'].opened_ms).toBe(4242)
  })

  it('does not mutate what it was given', () => {
    const held = {}
    applyPosition(held, 'hyperliquid', pos())
    expect(held).toEqual({})
  })
})

describe('applyOrder', () => {
  const ord = (over = {}) => ({ venue_order_id: 'V-1', status: 'open', qty: 0.01, ...over })

  it('holds a live order', () => {
    expect(Object.keys(applyOrder({}, 'hyperliquid', ord()))).toEqual(['hyperliquid:V-1'])
  })

  it('drops one the venue has finished with', () => {
    const held = applyOrder({}, 'hyperliquid', ord())
    expect(applyOrder(held, 'hyperliquid', ord({ status: 'filled' }))).toEqual({})
  })

  it('returns what it was given when the finished order was not held', () => {
    const held = { 'hyperliquid:V-9': ord({ venue_order_id: 'V-9' }) }
    expect(applyOrder(held, 'hyperliquid', ord({ status: 'canceled' }))).toBe(held)
  })

  // The reason this is a merge. A frame off the private stream is the venue's
  // view and carries only what the venue knows: not our row id, and not the
  // bracket a venue that keeps one inline never reports as an order. Those
  // arrive from the ledger, and replacing the entry throws them away on the
  // next tick the exchange sends.
  it('keeps the ledger fields a venue frame does not carry', () => {
    const held = { 'hyperliquid:V-1': { ...ord(), id: 'row-uuid', tp: 76000, sl: 69000 } }
    const got = applyOrder(held, 'hyperliquid', ord({ status: 'partial', filled_qty: 0.005 }))

    expect(got['hyperliquid:V-1']).toMatchObject({
      id: 'row-uuid', tp: 76000, sl: 69000,
      status: 'partial', filled_qty: 0.005,
    })
  })

  it('lets the venue win on what it does carry', () => {
    const held = { 'hyperliquid:V-1': ord({ qty: 0.01 }) }
    expect(applyOrder(held, 'hyperliquid', ord({ qty: 0.02 }))['hyperliquid:V-1'].qty).toBe(0.02)
  })

  // An order whose fate is unknown stays on screen: the request went out, no
  // answer came back, and it may well be resting at the exchange.
  it('keeps an order whose fate is unknown', () => {
    const held = applyOrder({}, 'hyperliquid', ord())
    expect(applyOrder(held, 'hyperliquid', ord({ status: 'unknown' }))['hyperliquid:V-1']).toBeDefined()
  })

  it('does not mutate what it was given', () => {
    const held = { 'hyperliquid:V-1': ord() }
    const before = structuredClone(held)
    applyOrder(held, 'hyperliquid', ord({ qty: 0.05 }))
    expect(held).toEqual(before)
  })
})

describe('findOrderKey', () => {
  const held = {
    'hyperliquid:V-1': { id: 'row-9', venue_order_id: 'V-1', coid: 'C-1' },
    'other:V-1': { venue_order_id: 'V-1' },
  }

  it('takes the key straight where the id is the one it is keyed by', () => {
    expect(findOrderKey(held, 'hyperliquid', 'V-1')).toBe('hyperliquid:V-1')
  })

  // The chart hands out our ledger row id wherever it has one.
  it('finds it by our row id too, which is what the chart holds', () => {
    expect(findOrderKey(held, 'hyperliquid', 'row-9')).toBe('hyperliquid:V-1')
  })

  it('stays on its own venue', () => {
    expect(findOrderKey(held, 'other', 'row-9')).toBe('')
  })

  it('answers nothing for an order this tab is not holding', () => {
    expect(findOrderKey(held, 'hyperliquid', 'V-77')).toBe('')
    expect(findOrderKey(held, 'hyperliquid', '')).toBe('')
  })
})

describe('applyAmend', () => {
  const held = {
    'hyperliquid:V-1': { venue_order_id: 'V-1', symbol: 'BTCUSDT', price: 100, qty: 2, tp: 130 },
  }

  it('moves the price the drag was let go at, before the venue has answered', () => {
    const next = applyAmend(held, 'hyperliquid', 'V-1', { price: 110 })
    expect(next['hyperliquid:V-1'].price).toBe(110)
    // And nothing else about the order, which is the venue's to report.
    expect(next['hyperliquid:V-1'].qty).toBe(2)
    expect(next['hyperliquid:V-1'].tp).toBe(130)
  })

  // What the drag sends now, and the field a stop entry's level actually lives
  // in. Sending a price for one set the price of an order that has none and
  // left the trigger where it was, so the line moved here and the order never
  // moved at the exchange.
  it('moves a stop by the trigger the drag names', () => {
    const stop = { 'hyperliquid:V-2': { venue_order_id: 'V-2', trigger_price: 90, qty: 1 } }
    const next = applyAmend(stop, 'hyperliquid', 'V-2', { trigger_price: 95 })
    expect(next['hyperliquid:V-2'].trigger_price).toBe(95)
    expect(next['hyperliquid:V-2'].price).toBeUndefined()
  })

  // The older reading, kept for anything that still names a price on an order
  // that has only a trigger.
  it('writes a stop entry onto its trigger, which is the only level it has', () => {
    const stop = { 'hyperliquid:V-2': { venue_order_id: 'V-2', trigger_price: 90, qty: 1 } }
    const next = applyAmend(stop, 'hyperliquid', 'V-2', { price: 95 })
    expect(next['hyperliquid:V-2'].trigger_price).toBe(95)
    expect(next['hyperliquid:V-2'].price).toBeUndefined()
  })

  it('resizes, and takes both at once', () => {
    const next = applyAmend(held, 'hyperliquid', 'V-1', { price: 110, qty: 3 })
    expect(next['hyperliquid:V-1']).toMatchObject({ price: 110, qty: 3 })
  })

  it('leaves the map alone when there is nothing to amend', () => {
    expect(applyAmend(held, 'hyperliquid', 'V-77', { price: 110 })).toBe(held)
    expect(applyAmend(held, 'hyperliquid', 'V-1', null)).toBe(held)
  })

  it('does not touch what it was given', () => {
    applyAmend(held, 'hyperliquid', 'V-1', { price: 110 })
    expect(held['hyperliquid:V-1'].price).toBe(100)
  })
})

// Moving the SL replaces the SL and leaves the TP, at the venue and here. The
// answer carries only the new SL, so a TP nothing came back for is kept.
describe('applyLevels', () => {
  const tp = { venue: 'hyperliquid', symbol: 'DOGEUSDT', purpose: 'tp', venue_order_id: 'T1', trigger_price: 0.08069, status: 'open' }
  const sl = { venue: 'hyperliquid', symbol: 'DOGEUSDT', purpose: 'sl', venue_order_id: 'S1', trigger_price: 0.08006, status: 'open' }
  const other = { ...sl, symbol: 'BTCUSDT', venue_order_id: 'S9' }
  const held = { 'hyperliquid:T1': tp, 'hyperliquid:S1': sl, 'hyperliquid:S9': other }

  it('replaces the moved SL and keeps the TP nobody touched', () => {
    const newSl = { purpose: 'sl', venue_order_id: 'S2', trigger_price: 0.0799, status: 'open' }
    const next = applyLevels(held, 'hyperliquid', 'DOGEUSDT', { tp: 0.08069, sl: 0.0799 }, [newSl])
    expect(Object.keys(next).sort()).toEqual(['hyperliquid:S2', 'hyperliquid:S9', 'hyperliquid:T1'])
    expect(next['hyperliquid:S2'].symbol).toBe('DOGEUSDT')
  })

  it('drops a level that is no longer wanted, and only on this market', () => {
    const next = applyLevels(held, 'hyperliquid', 'DOGEUSDT', { tp: 0.08069, sl: 0 }, [])
    expect(Object.keys(next).sort()).toEqual(['hyperliquid:S9', 'hyperliquid:T1'])
  })

  it('drops the old level when its replacement was refused, and keeps the refusal out', () => {
    const refused = { purpose: 'sl', status: 'rejected', reject_reason: 'no' }
    const next = applyLevels(held, 'hyperliquid', 'DOGEUSDT', { tp: 0.08069, sl: 0.0799 }, [refused])
    expect(Object.keys(next).sort()).toEqual(['hyperliquid:S9', 'hyperliquid:T1'])
  })

  it('keeps both when nothing came back for a level still wanted', () => {
    const next = applyLevels(held, 'hyperliquid', 'DOGEUSDT', { tp: 0.08069, sl: 0.08006 }, [])
    expect(next).toEqual(held)
  })
})

// One order, one toast. Found live: a market close of 73 DOGE that crossed two
// resting orders came down as Sold 32 and Sold 41.
describe('fills of one order', () => {
  const fill = (qty, price) => ({ side: 'sell', symbol: 'DOGEUSDT', qty, price })

  it('says a single fill as it came', () => {
    expect(fillToast(addFill(null, fill(73, 0.08147)), 'Hyperliquid')).toEqual({
      kind: 'sell', title: 'Sold 73 DOGEUSDT', detail: 'at 0.08147 on Hyperliquid',
    })
  })

  it('adds up the pieces at their average price', () => {
    // 30 at 0.0814 is 2.442 and 10 at 0.0818 is 0.818: 3.26 for 40 DOGE, 0.0815 each.
    const sum = addFill(addFill(null, fill(30, 0.0814)), fill(10, 0.0818))
    expect(fillToast(sum, 'Hyperliquid')).toEqual({
      kind: 'sell', title: 'Sold 40 DOGEUSDT', detail: 'average at 0.0815 on Hyperliquid',
    })
  })

  it('leaves no float noise in the size', () => {
    const sum = addFill(addFill(null, { side: 'buy', symbol: 'BTCUSDT', qty: 0.001, price: 60000 }),
      { side: 'buy', symbol: 'BTCUSDT', qty: 0.002, price: 60000 })
    expect(fillToast(sum, 'Hyperliquid').title).toBe('Bought 0.003 BTCUSDT')
  })
})

// Hyperliquid's modify gives the order a new id under the same client id.
// Held under the old key, the bracket and the row id stayed behind there and
// the order at its new id arrived bare: the plan's lines left the chart on the
// first live drag of a resting limit.
describe('an order that comes back under a new venue id', () => {
  const held = {
    'hyperliquid:111': {
      id: 'row-1', venue_order_id: '111', coid: 'abc', symbol: 'XRPUSDC', side: 'buy',
      type: 'limit', price: 1.3006, qty: 9, status: 'open', tp: 1.5649, sl: 1.1684,
    },
  }

  it('moves to the new key and keeps what only the ledger knew', () => {
    const next = applyOrder(held, 'hyperliquid', {
      venue_order_id: '222', coid: 'abc', symbol: 'XRPUSDC', side: 'buy', type: '',
      qty: 9, filled_qty: 0, status: 'open',
    })
    expect(Object.keys(next)).toEqual(['hyperliquid:222'])
    const o = next['hyperliquid:222']
    expect(o).toMatchObject({ id: 'row-1', venue_order_id: '222', type: 'limit', price: 1.3006, tp: 1.5649, sl: 1.1684 })
  })

  it('leaves another venue holding the same client id alone', () => {
    const next = applyOrder(held, 'other', {
      venue_order_id: '9', coid: 'abc', symbol: 'XRPUSDT', side: 'buy', type: 'limit', qty: 1, status: 'open',
    })
    expect(Object.keys(next).sort()).toEqual(['hyperliquid:111', 'other:9'])
  })
})

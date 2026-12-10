/**
 * A stop the challenge never lets the account reach.
 *
 * A Propr challenge fails at a loss of its own, today's limit or the max
 * drawdown. A stop costing 62 with 40 left today is one the trade never
 * reaches: the challenge ends first. The chart draws where that happens and
 * the stop's box says it is past it.
 */
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { lossRoom, limitPrice, challengeFigures, stopPastLimit, stopPastLimitToast } from '../src/features/propr/challenge.js'
import { useStopPastLimit } from '../src/features/propr/useStopPastLimit.js'
import { paintOpenPosition } from '../src/features/chart/engine/paint/position.js'

// A 5K trial on a bad day: balance 4,812.31, today's floor 4,772.31 (40 left),
// the max drawdown floor 4,700 (112 left).
const challenge = {
  label: 'Free Trial 5,000', status: 'active', initial: 5000,
  balance: 4812.31, equity: 4812.31, target_equity: 5500,
  drawdown_floor: 4700, drawdown_type: 'static',
  day_start: 4920, daily_floor: 4772.31,
  profit_target_pct: 10, max_drawdown_pct: 6, max_daily_loss_pct: 3,
}

describe('lossRoom', () => {
  it('is the nearer of the two floors, counted from the balance', () => {
    const r = lossRoom(challengeFigures(challenge))
    expect(r.name).toBe('daily limit')
    expect(r.room).toBeCloseTo(40, 6)
  })

  it('names the max drawdown when that floor is the nearer one', () => {
    const r = lossRoom(challengeFigures({ ...challenge, daily_floor: 4600 }))
    expect(r).toEqual({ name: 'max loss', room: expect.closeTo(112.31, 6) })
  })

  it('is nothing with no challenge, and nothing once a floor is passed', () => {
    expect(lossRoom(null)).toBeNull()
    expect(lossRoom(challengeFigures({ ...challenge, balance: 4760 }))).toBeNull()
  })
})

describe('limitPrice', () => {
  const room = { room: 40, name: 'daily limit' }
  it('is under the entry for a long and over it for a short', () => {
    expect(limitPrice(room, 'long', 100, 2)).toBe(80)
    expect(limitPrice(room, 'short', 100, 2)).toBe(120)
  })
  it('is nothing without a size', () => {
    expect(limitPrice(room, 'long', 100, 0)).toBe(0)
    expect(limitPrice(null, 'long', 100, 2)).toBe(0)
  })
})

function canvas() {
  const texts = []
  const g = new Proxy({
    fillText(t, x, y) { texts.push({ t: String(t), y }) },
    measureText(s) { return { width: String(s).length * 6 } },
  }, { get: (t, k) => (k in t ? t[k] : () => {}), set: () => true })
  return { g, texts }
}

const plot = { x: 0, y: 0, w: 700, h: 400 }
const toY = (p) => 400 - p
// Long 2 from 200, so each point is 2 USDC. 40 left today puts the limit at
// 180; a stop at 169 costs 62 and is past it, one at 190 costs 20 and is not.
const scene = (sl, room) => ({
  plot, toY, priceW: 60, dp: 2, quoteAsset: 'USDC', positionQty: 2,
  position: { side: 'long', entry: 200, tp: 300, sl, qty: 2, tpSet: true, slSet: true },
  pickedLevel: null, hits: {}, hiddenLevels: new Set(), lossRoom: room,
})
const words = (c) => c.texts.map((t) => t.t).join(' | ')

describe('the chart', () => {
  const room = { room: 40, name: 'daily limit' }

  it('draws the limit and says so on a stop past it', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(169, room))
    expect(words(c)).toContain('-62.00 USDC')
    expect(words(c)).toContain('past daily limit')
    const line = c.texts.find((t) => t.t.startsWith('DAILY LIMIT'))
    expect(line?.t).toContain('180')
  })

  it('says nothing of the limit when the stop comes first', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(190, room))
    expect(words(c)).not.toContain('past daily limit')
    expect(words(c)).not.toContain('DAILY LIMIT')
  })

  it('draws the limit for a trade with no stop', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(0, room))
    expect(words(c)).toContain('DAILY LIMIT')
  })

  it('draws nothing of it off a challenge', () => {
    const c = canvas()
    paintOpenPosition(c.g, scene(169, null))
    expect(words(c)).not.toMatch(/limit/i)
  })
})

describe('stopPastLimit', () => {
  const room = { room: 23.04, name: 'daily limit' }

  it('names a stop that loses more than is left, and where the challenge fails instead', () => {
    // Long 0.1 BTC from 47,600 with the stop at 46,976: 62.40 lost at the stop.
    const past = stopPastLimit(room, { side: 'long', entry: 47600, sl: 46976, qty: 0.1 })
    expect(past.loss).toBeCloseTo(62.4, 6)
    expect(past.left).toBe(23.04)
    expect(past.at).toBeCloseTo(47600 - 230.4, 6)
  })

  it('says nothing of a stop the room covers, or of no stop', () => {
    expect(stopPastLimit(room, { side: 'long', entry: 47600, sl: 47450, qty: 0.1 })).toBeNull()
    expect(stopPastLimit(room, { side: 'long', entry: 47600, sl: 0, qty: 0.1 })).toBeNull()
    expect(stopPastLimit(null, { side: 'long', entry: 47600, sl: 46976, qty: 0.1 })).toBeNull()
  })

  it('reads a short the other way up', () => {
    expect(stopPastLimit(room, { side: 'short', entry: 47600, sl: 48224, qty: 0.1 })).not.toBeNull()
    expect(stopPastLimit(room, { side: 'short', entry: 47600, sl: 47700, qty: 0.1 })).toBeNull()
  })

  // A note rather than an error: in red it read as a stop that would not move
  // past the limit, when it had moved and was set (2026-12-07).
  it('pops up in words, as a note and not an error', () => {
    const t = stopPastLimitToast('BTCUSDC', stopPastLimit(room, { side: 'long', entry: 47600, sl: 46976, qty: 0.1 }), 0)
    expect(t.kind).toBe('note')
    expect(t.title).toBe('Daily Limit Before Your Stop')
    expect(t.detail).toBe("Your stop is set. It would lose 62.40 USDC and 23.04 USDC is left of today's loss limit, "
      + 'so the challenge fails first, at 47,370.')
    expect(t.key).toBe('stop-past-limit:BTCUSDC')
  })
})

describe('the pop-up', () => {
  const room = { room: 23.04, name: 'daily limit' }
  const trade = (sl) => [{ symbol: 'BTCUSDC', side: 'long', entry: 47600, sl, qty: 0.1 }]

  it('comes once for a stop, again when the stop moves further out, and not for a stop inside', () => {
    const toast = vi.fn()
    const view = renderHook(({ list }) => useStopPastLimit(room, list, toast), { initialProps: { list: trade(46976) } })
    expect(toast).toHaveBeenCalledTimes(1)
    view.rerender({ list: trade(46976) })
    expect(toast).toHaveBeenCalledTimes(1)
    view.rerender({ list: trade(46900) })
    expect(toast).toHaveBeenCalledTimes(2)
    view.rerender({ list: trade(47500) })
    expect(toast).toHaveBeenCalledTimes(2)
    // Back out past it after coming inside: said again.
    view.rerender({ list: trade(46900) })
    expect(toast).toHaveBeenCalledTimes(3)
  })

  it('stays quiet off a challenge', () => {
    const toast = vi.fn()
    renderHook(() => useStopPastLimit(null, trade(46000), toast))
    expect(toast).not.toHaveBeenCalled()
  })
})

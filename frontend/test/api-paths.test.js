/**
 * Where the order routes are.
 *
 * These were thirteen template literals inside thirteen callbacks. Getting one
 * wrong does not throw: an unescaped id or a dropped hint answers 400 or 404
 * about an order that exists, and on a screen that reads as the order being
 * gone. So the path building is its own thing now, and this is what checks it.
 */
import { describe, it, expect } from 'vitest'
import {
  orderHints,
  orderPath,
  orderProtectPath,
  positionPath,
} from '../src/shared/api/orders.js'

describe('orderHints', () => {
  it('carries both when both are known', () => {
    expect(orderHints('hyperliquid', 'BTCUSDT')).toBe('?venue=hyperliquid&symbol=BTCUSDT')
  })

  // An absent hint is not an error. The server finds the order by id and uses
  // these only to narrow the search when the id is the venue's rather than
  // ours, so a missing one costs a wider lookup and nothing else.
  it('omits what it does not have rather than sending it empty', () => {
    expect(orderHints('hyperliquid', '')).toBe('?venue=hyperliquid')
    expect(orderHints('', 'BTCUSDT')).toBe('?symbol=BTCUSDT')
    expect(orderHints('', '')).toBe('')
    expect(orderHints(undefined, undefined)).toBe('')
  })
})

describe('orderPath', () => {
  it('names the order and carries the hints', () => {
    expect(orderPath('V-1', 'hyperliquid', 'BTCUSDT'))
      .toBe('/api/orders/V-1?venue=hyperliquid&symbol=BTCUSDT')
  })

  it('is just the order when there are no hints', () => {
    expect(orderPath('V-1')).toBe('/api/orders/V-1')
  })

  // Our own ids are uuids and the venue's are digits, so this has never had
  // anything to escape. It escapes anyway, because the failure if one ever
  // arrives with a slash in it is a path that means a different route.
  it('escapes an id that would otherwise change the route', () => {
    expect(orderPath('a/b')).toBe('/api/orders/a%2Fb')
    expect(orderPath('a?b=1')).toBe('/api/orders/a%3Fb%3D1')
    expect(orderPath('a b')).toBe('/api/orders/a%20b')
  })
})

describe('orderProtectPath', () => {
  it('puts protect after the id and the hints after that', () => {
    expect(orderProtectPath('V-1', 'other', 'ETHUSDT'))
      .toBe('/api/orders/V-1/protect?venue=other&symbol=ETHUSDT')
  })

  // The hints used to be sent here as `?venue=&symbol=` when neither was known,
  // and omitted everywhere else. The server reads both as absent, so the two
  // shapes always meant the same thing; they are one shape now.
  it('omits empty hints, the way every other order route does', () => {
    expect(orderProtectPath('V-1')).toBe('/api/orders/V-1/protect')
  })
})

describe('positionPath', () => {
  it('names the market and the thing being done to it', () => {
    expect(positionPath('hyperliquid', 'BTCUSDT', 'close'))
      .toBe('/api/positions/hyperliquid/BTCUSDT/close')
    expect(positionPath('other', 'SOLUSDT', 'protect'))
      .toBe('/api/positions/other/SOLUSDT/protect')
    expect(positionPath('hyperliquid', 'ETHUSDT', 'margin'))
      .toBe('/api/positions/hyperliquid/ETHUSDT/margin')
  })

  it('escapes both segments', () => {
    expect(positionPath('a/b', 'c/d', 'close')).toBe('/api/positions/a%2Fb/c%2Fd/close')
  })
})

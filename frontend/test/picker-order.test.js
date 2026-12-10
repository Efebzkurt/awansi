/**
 * The order a coin's contracts are offered in.
 *
 * A venue can list five perpetuals whose symbol starts with BTC: BTCUSDT, BTCUSDC,
 * BTCUSD1, BTCU and BTCDOMUSDT, and a sixth, ETHBTC, that is margined in BTC.
 * Typing "btc" has to lead with the one somebody means.
 *
 * Sorting on the whole symbol string does not: it puts BTCUSDC above BTCUSDT
 * and BTCU above both, so the first three rows would be markets almost nobody
 * trades. The alphabet has no opinion about liquidity, so the comparator does.
 */
import { describe, it, expect } from 'vitest'
import { byMarket } from '../src/features/market/SymbolPicker.jsx'

// The real BTC rows from /api/symbols, in the order the endpoint returns them,
// which is the venue's own spelling order.
const btcRows = [
  { symbol: 'BTCDOMUSDT', base: 'BTCDOM', quote: 'USDT' },
  { symbol: 'BTCU', base: 'BTC', quote: 'U' },
  { symbol: 'BTCUSD1', base: 'BTC', quote: 'USD1' },
  { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
  { symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' },
]

const order = (rows) => [...rows].sort(byMarket).map((r) => r.symbol)

describe('byMarket', () => {
  it('leads with USDT, then USDC, then the rest', () => {
    expect(order(btcRows)).toEqual([
      'BTCUSDT',
      'BTCUSDC',
      // Behind the two real books, and alphabetical among themselves: these are
      // quoted in tokens most accounts hold none of.
      'BTCU',
      'BTCUSD1',
      // A different coin entirely, so it sorts after every BTC contract rather
      // than interleaving with them on spelling.
      'BTCDOMUSDT',
    ])
  })

  it('groups every contract on one coin together', () => {
    const mixed = [
      { symbol: 'ETHUSDC', base: 'ETH', quote: 'USDC' },
      { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
      { symbol: 'ETHUSDT', base: 'ETH', quote: 'USDT' },
      { symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' },
    ]
    expect(order(mixed)).toEqual(['BTCUSDT', 'BTCUSDC', 'ETHUSDT', 'ETHUSDC'])
  })

  it('does not care how the venue cased the quote asset', () => {
    const odd = [
      { symbol: 'BTCUSDC', base: 'BTC', quote: 'usdc' },
      { symbol: 'BTCU', base: 'BTC', quote: 'U' },
      { symbol: 'BTCUSDT', base: 'BTC', quote: 'usdt' },
    ]
    expect(order(odd)).toEqual(['BTCUSDT', 'BTCUSDC', 'BTCU'])
  })

  it('is stable on a row with nothing to go on', () => {
    // A row from an older build, saved before quote was stored. It must sort
    // somewhere definite rather than throwing.
    const partial = [
      { symbol: 'BTCUSDC', base: 'BTC' },
      { symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' },
    ]
    expect(order(partial)).toEqual(['BTCUSDT', 'BTCUSDC'])
  })
})

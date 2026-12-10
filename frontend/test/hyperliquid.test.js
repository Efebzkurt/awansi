import { describe, it, expect } from 'vitest'
import { newClientOrderID } from '../src/shared/lib/clientOrderId.js'
import { rowOnVenue, symbolOnVenue, settleOf } from '../src/shared/lib/symbol.js'
import { forWallet } from '../src/shared/lib/wallet.js'
import { nameOf } from '../src/shared/lib/venues.js'

describe('client order ids', () => {
  // Hyperliquid carries a client id as a 128-bit number, 0x and thirty-two hex
  // digits: the digits alone
  // satisfy both, and the venue client adds the prefix.
  it('are thirty-two lower case hex digits, and different every time', () => {
    const seen = new Set()
    for (let i = 0; i < 200; i++) {
      const id = newClientOrderID()
      expect(id).toMatch(/^[0-9a-f]{32}$/)
      seen.add(id)
    }
    expect(seen.size).toBe(200)
  })
})

describe('a saved market on this exchange', () => {
  const hl = {
    BTCUSDC: { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
    KPEPEUSDC: { symbol: 'KPEPEUSDC', base: 'kPEPE', quote: 'USDC' },
  }
  // A screen saved before the terminal traded on Hyperliquid alone names the
  // USDT contract, and is put on the USDC one with the same coin.
  it('moves a saved USDT chart onto the USDC contract by its coin', () => {
    expect(symbolOnVenue('BTCUSDT', hl)).toBe('BTCUSDC')
    expect(symbolOnVenue('KPEPEUSDT', hl)).toBe('KPEPEUSDC')
  })

  it('keeps a market the exchange lists, and leaves one it does not', () => {
    expect(symbolOnVenue('BTCUSDC', hl)).toBe('BTCUSDC')
    expect(symbolOnVenue('DOGEUSDT', hl)).toBeNull()
  })

  // The watchlist row, not only its symbol: a row that kept quote USDT was
  // priced off BTCUSDC and still labelled USDT beside a chart that said USDC.
  it('moves a saved USDT watchlist row onto the USDC contract, label and all', () => {
    const row = { symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: 'Bitcoin' }
    expect(rowOnVenue(row, hl)).toEqual({ symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC', name: 'Bitcoin' })
    expect(row.symbol).toBe('BTCUSDT')
    const listed = { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC', name: 'Bitcoin' }
    expect(rowOnVenue(listed, hl)).toBe(listed)
  })

  it('settles every market in USDC', () => {
    expect(settleOf()).toBe('USDC')
  })
})

describe('the wallet', () => {
  it('signs typed data in the form every wallet takes, without changing it', () => {
    const typed = {
      types: { EIP712Domain: [] },
      primaryType: 'HyperliquidTransaction:ApproveAgent',
      domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: '0xa4b1',
        verifyingContract: '0x0000000000000000000000000000000000000000', salt: '' },
      message: { nonce: '1' },
    }
    const out = forWallet(typed)
    expect(out.domain.chainId).toBe(42161)
    expect('salt' in out.domain).toBe(false)
    expect(typed.domain.chainId).toBe('0xa4b1')
    expect(out.message).toEqual(typed.message)
  })

  it('names the exchange', () => {
    expect(nameOf('hyperliquid')).toBe('Hyperliquid')
  })
})


describe('a saved market and the builder exchange', () => {
  const both = {
    'XYZ:GOLDUSDC': { symbol: 'XYZ:GOLDUSDC', base: 'GOLD', quote: 'USDC', dex: 'xyz' },
    GOLDUSDC: { symbol: 'GOLDUSDC', base: 'GOLD', quote: 'USDC' },
    'XYZ:TSLAUSDC': { symbol: 'XYZ:TSLAUSDC', base: 'TSLA', quote: 'USDC', dex: 'xyz' },
  }
  // The same ticker on two exchanges is two markets. A coin saved as GOLDUSDT
  // stays a coin, and xyz's gold stays gold.
  it('never moves a market across exchanges by its ticker', () => {
    expect(symbolOnVenue('GOLDUSDT', both)).toBe('GOLDUSDC')
    expect(symbolOnVenue('XYZ:GOLDUSDC', both)).toBe('XYZ:GOLDUSDC')
    expect(symbolOnVenue('TSLAUSDT', both)).toBeNull()
  })
})

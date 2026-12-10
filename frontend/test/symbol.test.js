/**
 * Reading a market's name, for the two places with nothing better to go on.
 *
 * The instrument list is the authority: it carries base and quote as the venue
 * reports them. These are for a watchlist row restored from localStorage before
 * that list has loaded, and for a resting order that names a symbol and nothing
 * else.
 *
 * Worth testing because the version this replaces stripped USDT alone, so every
 * USDC row added from the picker stored "BTCUSDC" as its base asset, missed the
 * logo lookup keyed on the asset, and drew a lettermark where every other row
 * had a logo. A wrong answer here is invisible until somebody looks at it.
 */
import { describe, it, expect } from 'vitest'
import { baseOf, quoteOf, QUOTES, shownSymbol } from '../src/shared/lib/symbol.js'

describe('baseOf', () => {
  it('takes the quote asset off', () => {
    expect(baseOf('BTCUSDT')).toBe('BTC')
    expect(baseOf('BTCUSDC')).toBe('BTC')
  })

  it('leaves a multiplied contract s prefix alone', () => {
    // 1000PEPE is the contract's base as the venue reports it. Reducing it to
    // PEPE is a separate question, and the server answers it for the icon.
    expect(baseOf('1000PEPEUSDT')).toBe('1000PEPE')
    expect(baseOf('1000000MOGUSDC')).toBe('1000000MOG')
  })

  it('returns a name it does not recognise whole', () => {
    // Mangling beats nothing only if the guess is right. A symbol quoted in
    // something this list has not caught up with comes back as it arrived.
    expect(baseOf('BTCEUR')).toBe('BTCEUR')
    expect(baseOf('')).toBe('')
  })

  it('does not eat a name that is only the quote asset', () => {
    // The length guard. Without it USDT would reduce to the empty string, and
    // a row with no base is a row with no icon and no label.
    expect(baseOf('USDT')).toBe('USDT')
  })
})

describe('quoteOf', () => {
  it('names the currency a contract is quoted in', () => {
    expect(quoteOf('BTCUSDT')).toBe('USDT')
    expect(quoteOf('BTCUSDC')).toBe('USDC')
  })

  it('tries the longer suffixes first', () => {
    // USDT and USDC both end in a USD that is not their quote asset, so the
    // order of QUOTES is load-bearing rather than cosmetic.
    expect(QUOTES.indexOf('USD')).toBe(QUOTES.length - 1)
    expect(quoteOf('ETHUSD')).toBe('USD')
  })

  it('says nothing rather than guessing', () => {
    // A figure labelled with the wrong currency is worse than one labelled with
    // nothing: the reader cannot tell that it is wrong.
    expect(quoteOf('BTCEUR')).toBe('')
    expect(quoteOf('')).toBe('')
  })
})

describe('a market on a builder exchange', () => {
  // xyz's markets carry the exchange in front, and the base is the bare
  // ticker: a label reading XYZ:TSLA is the venue's wire name leaking.
  it('reads the bare ticker, the quote and the exchange', async () => {
    const { dexOf } = await import('../src/shared/lib/symbol.js')
    expect(baseOf('XYZ:TSLAUSDC')).toBe('TSLA')
    expect(quoteOf('XYZ:TSLAUSDC')).toBe('USDC')
    expect(dexOf('XYZ:TSLAUSDC')).toBe('xyz')
    expect(dexOf('BTCUSDC')).toBe('')
  })
})

describe('shownSymbol', () => {
  // A title reads an xyz market in the same form as a coin, with no tag.
  it('takes the exchange prefix off and leaves a coin alone', () => {
    expect(shownSymbol('XYZ:TSLAUSDC')).toBe('TSLAUSDC')
    expect(shownSymbol('BTCUSDC')).toBe('BTCUSDC')
    expect(shownSymbol('')).toBe('')
  })
})

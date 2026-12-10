/**
 * Which balance the order ticket sizes against.
 *
 * A venue used to be one balance because a venue was one currency. A market
 * margins its USDC contracts out of a USDC wallet, so on an account holding 27
 * USDT and no USDC, BTCUSDT has 27 available and BTCUSDC has nothing, and the
 * ticket has to say so before the order goes rather than after the venue
 * refuses it.
 *
 * Three answers, and keeping them apart is the whole job: that much, none of
 * it, and nobody has asked yet. The third one draws a dash. A figure nobody has
 * read drawn as a zero is the "$0 then $25" sequence the header refuses to
 * show, and as an arming block it would refuse trades on a healthy account.
 */
import { describe, it, expect } from 'vitest'
import { collateralFor, venueWorth, exceedsFree } from '../src/shared/lib/money.js'

const walled = {
  venue: 'hyperliquid',
  asset: 'USDT',
  equity: 27,
  free: 27,
  free_known: true,
  assets: [{ asset: 'USDT', free: 27, used: 0, total: 27 }],
}

describe('collateralFor', () => {
  it('answers with the line the symbol margins in', () => {
    expect(collateralFor(walled, 'USDT')).toMatchObject({ asset: 'USDT', free: 27 })
  })

  it('reads an asset absent from the sheet as nothing available', () => {
    // Not undefined. A venue does not carry a row for a currency the account
    // has never held, so absent from a sheet that did arrive is a zero.
    expect(collateralFor(walled, 'USDC')).toMatchObject({ asset: 'USDC', free: 0, equity: 0 })
  })

  it('folds case, because the two sides come from different payloads', () => {
    // The quote asset comes off the instrument list and the sheet off a balance
    // frame, and nothing guarantees the venue spells them the same way.
    expect(collateralFor(walled, 'usdt').free).toBe(27)
  })

  it('says nothing at all until a sheet has been read', () => {
    const unread = { venue: 'hyperliquid', asset: 'USDT', equity: 27, free: 27, assets: null }
    const got = collateralFor(unread, 'USDC')
    expect(got.free).toBeUndefined()
    expect(got.equity).toBeUndefined()
    // And the dash follows from that, which is what every reader tests for.
    expect(Number.isFinite(got.free)).toBe(false)
  })

  it('has nothing to say about a venue that is not there', () => {
    expect(collateralFor(null, 'USDT')).toBeNull()
  })
})

describe('venueWorth', () => {
  it('adds up every collateral asset', () => {
    // The settle asset's line alone understates an account holding part of its
    // margin in USDC, which is the header bug this closes.
    const both = {
      ...walled,
      assets: [
        { asset: 'USDC', free: 5, total: 5 },
        { asset: 'USDT', free: 27, total: 27 },
      ],
    }
    expect(venueWorth(both)).toBe(32)
  })

  it('falls back to the headline on a balance nobody has itemised', () => {
    expect(venueWorth({ venue: 'other', equity: 500, assets: null })).toBe(500)
  })

  it('leaves out collateral it cannot state in dollars', () => {
    // A perpetual margined in BTC, or in a token like U, is reachable rather
    // than theoretical. Half a BTC added to a dollar total as 0.5 would be out by
    // tens of thousands, and this figure is drawn with a dollar sign.
    const mixed = {
      ...walled,
      assets: [
        { asset: 'BTC', free: 0.5, total: 0.5 },
        { asset: 'U', free: 1200, total: 1200 },
        { asset: 'USDT', free: 27, total: 27 },
      ],
    }
    expect(venueWorth(mixed)).toBe(27)
    // And the row itself still sizes an order, because a per-asset figure needs
    // no rate to be true.
    expect(collateralFor(mixed, 'BTC')).toMatchObject({ asset: 'BTC', free: 0.5 })
  })
})

describe('exceedsFree against an unread balance', () => {
  it('refuses nothing when there is no figure', () => {
    // The existing contract, restated because the arming block now depends on
    // it: an undefined free must never produce a refusal.
    expect(exceedsFree(100, collateralFor({ assets: null }, 'USDC').free)).toBe(false)
  })
})

/**
 * Where an order not yet placed would be liquidated.
 *
 * The fixtures are an exchange's own: BTCUSDT's ladder as its Leverage & Margin page
 * lists it, and the figures its order form showed for isolated 10x orders that
 * would rest rather than cross. The venue truncates to the tick, so the checks
 * allow a tick.
 */
import { describe, it, expect } from 'vitest'
import {
  rungFor, liquidationPrice, isolatedLiquidation, crossLiquidation, crossBacking, maintenanceOf,
  estimateEntry, liquidationWithMargin, OPEN_FEE,
} from '../src/features/ticket/liquidation.js'

const BTC = [
  { max_notional: 300_000, max_leverage: 150, mmr: 0.004, cum: 0 },
  { max_notional: 800_000, max_leverage: 100, mmr: 0.005, cum: 300 },
  { max_notional: 3_000_000, max_leverage: 75, mmr: 0.0065, cum: 1_500 },
  { max_notional: 12_000_000, max_leverage: 50, mmr: 0.01, cum: 12_000 },
]

describe('rungFor', () => {
  it('finds the first rung whose cap reaches the notional', () => {
    expect(rungFor(BTC, 180).mmr).toBe(0.004)
    expect(rungFor(BTC, 300_000).mmr).toBe(0.004)
    expect(rungFor(BTC, 300_001).mmr).toBe(0.005)
    expect(rungFor(BTC, 5_000_000).mmr).toBe(0.01)
  })

  it('stands the last rung in past the top of the ladder', () => {
    expect(rungFor(BTC, 1e12).mmr).toBe(0.01)
  })

  it('has no answer without a ladder or a size', () => {
    expect(rungFor(null, 100)).toBe(null)
    expect(rungFor([], 100)).toBe(null)
    expect(rungFor(BTC, 0)).toBe(null)
  })
})

describe('isolatedLiquidation', () => {
  // A real position: 60 DOGE bought at market on 10x isolated. The venue
  // reported an isolated wallet of 0.5021994, the 0.50412 posted less the
  // opening fee, and a liquidation price of 0.07614495.
  const DOGE = [{ max_notional: 80_000, max_leverage: 75, mmr: 0.0065, cum: 0 }]

  it('lands on the venue\'s figure given the venue\'s wallet', () => {
    const lp = liquidationPrice({ side: 'long', qty: 60, entry: 0.08402, wallet: 0.5021994, rung: DOGE[0] })
    expect(lp).toBeCloseTo(0.07614495, 7)
  })

  // Before the order, the wallet is not known, so the fee is taken off what it
  // posts. The estimate has to err toward the price, never away from it.
  it('estimates a fill a hair nearer the price than the venue put it', () => {
    const lp = isolatedLiquidation({ side: 'long', qty: 60, entry: 0.08402, leverage: 10, tiers: DOGE })
    expect(lp).toBeGreaterThan(0.07614495)
    expect((lp - 0.07614495) / 0.07614495).toBeLessThan(0.0002)
  })

  // the order form leaves the fee out of an isolated estimate: 54,216.8 for a
  // resting long of 0.003 at 60,000, 98,605.5 for a short of 0.002 at 90,000.
  // With the fee in, both sit nearer the price than the form's.
  it('sits on the cautious side of the order form', () => {
    const long = isolatedLiquidation({ side: 'long', qty: 0.003, entry: 60_000, leverage: 10, tiers: BTC })
    const short = isolatedLiquidation({ side: 'short', qty: 0.002, entry: 90_000, leverage: 10, tiers: BTC })
    expect(long).toBeGreaterThan(54_216.8)
    expect(short).toBeLessThan(98_605.5)
    expect(long).toBeCloseTo((180 - (18 - 180 * OPEN_FEE)) / (0.003 * 0.996), 6)
    expect(short).toBeCloseTo((18 - 180 * OPEN_FEE + 180) / (0.002 * 1.004), 6)
  })

  // Past the first rung the maintenance amount is what keeps the estimate
  // honest: without it a 500,000 position would be priced as if every dollar
  // of it carried the higher rate.
  it('takes the maintenance amount of the rung the position lands on', () => {
    const qty = 10
    const entry = 50_000
    const lev = 20
    const lp = isolatedLiquidation({ side: 'long', qty, entry, leverage: lev, tiers: BTC })
    const wallet = (qty * entry) / lev - qty * entry * OPEN_FEE
    // Where the equity left equals the maintenance margin the rung asks for.
    const equity = wallet + qty * (lp - entry)
    const maint = qty * lp * 0.005 - 300
    expect(equity).toBeCloseTo(maint, 6)
  })

  it('merges into a position already open on the same side', () => {
    const held = { qty: 0.003, entry: 60_000, wallet: 18 }
    const lp = isolatedLiquidation({
      side: 'long', qty: 0.003, entry: 58_000, leverage: 10, tiers: BTC, held,
    })
    // One position of 0.006 at 59,000 holding both margins: the 18 already in
    // it, and the 17.4 the order posts less its opening fee.
    const wallet = 18 + 17.4 - 0.003 * 58_000 * OPEN_FEE
    const same = liquidationPrice({ side: 'long', qty: 0.006, entry: 59_000, wallet, rung: BTC[0] })
    expect(lp).toBeCloseTo(same, 6)
  })

  it('refuses to guess the margin of a position it cannot see', () => {
    const held = { qty: 0.003, entry: 60_000, wallet: 0 }
    expect(isolatedLiquidation({
      side: 'long', qty: 0.003, entry: 58_000, leverage: 10, tiers: BTC, held,
    })).toBe(0)
  })

  it('has no answer without the maintenance rate', () => {
    const bare = [{ max_notional: 300_000, max_leverage: 150 }]
    expect(isolatedLiquidation({ side: 'long', qty: 1, entry: 60_000, leverage: 10, tiers: bare })).toBe(0)
  })

  // At 1x a long has the whole notional behind it, less the opening fee, so the
  // price that takes it away is the fee's worth above nothing.
  it('puts a 1x long a fee above zero', () => {
    const lp = isolatedLiquidation({ side: 'long', qty: 1, entry: 60_000, leverage: 1, tiers: BTC })
    expect(lp).toBeCloseTo((60_000 * OPEN_FEE) / 0.996, 6)
  })

  it('answers nothing where the answer is not a price', () => {
    expect(liquidationPrice({ side: 'long', qty: 1, entry: 60_000, wallet: 61_000, rung: BTC[0] })).toBe(0)
  })
})

// The same account in cross, Single-Asset mode, with 27.0564 USDT in the wallet
// and nothing open. the order form showed these for orders that would rest.
describe('crossLiquidation', () => {
  const WALLET = 27.0564

  it('matches the order form on a resting long, opening fee included', () => {
    const lp = crossLiquidation({ side: 'long', qty: 0.003, entry: 60_000, tiers: BTC, wallet: WALLET })
    expect(lp).toBeGreaterThanOrEqual(51_216.0)
    expect(lp).toBeLessThan(51_216.1)
  })

  it('matches the order form on a resting short, opening fee included', () => {
    const lp = crossLiquidation({ side: 'short', qty: 0.002, entry: 90_000, tiers: BTC, wallet: WALLET })
    expect(lp).toBeGreaterThanOrEqual(103_070.9)
    expect(lp).toBeLessThan(103_071.0)
  })

  it('takes the opening fee on the order, not on the position it joins', () => {
    const held = { qty: 0.003, entry: 60_000, upnl: 0 }
    const lp = crossLiquidation({
      side: 'long', qty: 0.001, entry: 60_000, tiers: BTC, wallet: WALLET, held,
    })
    const fee = 0.001 * 60_000 * OPEN_FEE
    const same = liquidationPrice({ side: 'long', qty: 0.004, entry: 60_000, wallet: WALLET - fee, rung: BTC[0] })
    expect(lp).toBeCloseTo(same, 6)
  })

  // The held position's PnL is the distance from its entry to the price, which
  // the formula already measures, so counting it again in the account's PnL
  // would move the price by the PnL twice.
  it('does not count the held position\'s PnL twice', () => {
    const held = { qty: 0.003, entry: 60_000, upnl: 12 }
    const withHeld = crossLiquidation({
      side: 'long', qty: 0.001, entry: 62_000, tiers: BTC, wallet: WALLET, upnl: 12, held,
    })
    const flat = crossLiquidation({
      side: 'long', qty: 0.001, entry: 62_000, tiers: BTC, wallet: WALLET, upnl: 0, held: { ...held, upnl: 0 },
    })
    expect(withHeld).toBeCloseTo(flat, 6)
  })

  it('lets the other cross positions lend their PnL and claim their maintenance', () => {
    const ETH = [{ max_notional: 50_000, max_leverage: 100, mmr: 0.005, cum: 0 }]
    const other = { qty: 0.5, mark: 3_000, upnl: 20, tiers: ETH }
    const lp = crossLiquidation({
      side: 'long', qty: 0.003, entry: 60_000, tiers: BTC, wallet: WALLET, upnl: 20, others: [other],
    })
    const rest = 20 - maintenanceOf(ETH, 0.5, 3_000) - 0.003 * 60_000 * OPEN_FEE
    const same = liquidationPrice({ side: 'long', qty: 0.003, entry: 60_000, wallet: WALLET, rest, rung: BTC[0] })
    expect(maintenanceOf(ETH, 0.5, 3_000)).toBeCloseTo(7.5, 9)
    expect(lp).toBeCloseTo(same, 6)
  })

  it('refuses to leave out a position whose maintenance it cannot work out', () => {
    const other = { qty: 1, mark: 3_000, upnl: 0, tiers: null }
    expect(crossLiquidation({
      side: 'long', qty: 0.003, entry: 60_000, tiers: BTC, wallet: WALLET, others: [other],
    })).toBe(0)
  })

  it('has no answer without the cross wallet', () => {
    expect(crossLiquidation({ side: 'long', qty: 0.003, entry: 60_000, tiers: BTC, wallet: undefined })).toBe(0)
  })

  // A small order on a big account: the long cannot be liquidated above zero.
  it('answers nothing where the account can carry the position through zero', () => {
    expect(crossLiquidation({ side: 'long', qty: 0.001, entry: 60_000, tiers: BTC, wallet: 100_000 })).toBe(0)
  })
})

// The cross positions behind an estimate, carried to the venue's live mark: the
// PnL summed is the cross PnL now, not as of the last balance poll.
describe('crossBacking', () => {
  const ETH = [{ max_notional: 50_000, max_leverage: 125, mmr: 0.005, cum: 0 }]
  const tiers = { BTCUSDT: BTC, ETHUSDT: ETH }
  const btc = { symbol: 'BTCUSDT', side: 'buy', qty: 0.01, entry: 60_000, mark: 61_000, upnl: 9.8, at_ms: 1_000 }
  const eth = { symbol: 'ETHUSDT', side: 'sell', qty: 2, entry: 3_000, mark: 2_900, upnl: 199.5, at_ms: 1_000 }

  it('sums every position at its live mark, and prices the others there', () => {
    const marks = { ETHUSDT: { mark: 2_950, at_ms: 2_000 } }
    const got = crossBacking([btc, eth], 'BTCUSDT', (s) => marks[s], (s) => tiers[s])
    // BTC has no newer mark and keeps the venue's 9.8; ETH's short gave back 100.
    expect(got.upnl).toBeCloseTo(9.8 + 99.5, 10)
    expect(got.heldUpnl).toBeCloseTo(9.8, 10)
    expect(got.others).toEqual([{ qty: 2, mark: 2_950, upnl: 99.5, tiers: ETH }])
  })

  it('is the venue figures unchanged where no mark is newer', () => {
    const got = crossBacking([btc, eth], 'SOLUSDT', () => undefined, (s) => tiers[s])
    expect(got.upnl).toBeCloseTo(209.3, 10)
    expect(got.heldUpnl).toBe(0)
    expect(got.others.map((o) => o.mark)).toEqual([61_000, 2_900])
  })

  it('prices a position with no mark at its entry', () => {
    const unmarked = { ...eth, mark: 0, upnl: 0 }
    expect(crossBacking([unmarked], 'BTCUSDT', () => undefined, (s) => tiers[s]).others[0].mark).toBe(3_000)
  })
})

// A live account in cross, Single-Asset mode: 27.04478302 USDT in the cross
// wallet, a 30 ADA cross long from 0.2023, and XRPUSDT limit longs at 20x that
// would rest, compared with the order form at the same price and size.
//
// The form counts the other position's PnL but not its maintenance margin.
// the published formula counts both, and so does the terminal, which
// puts the estimate that maintenance over the order's size nearer the price.
describe('a cross estimate with another cross position open', () => {
  const WALLET = 27.04478302
  const XRP = [{ max_notional: 40_000, max_leverage: 100, mmr: 0.005 }]
  const ADA = [{ max_notional: 10_000, max_leverage: 75, mmr: 0.005 }]
  const ada = { symbol: 'ADAUSDT', side: 'buy', qty: 30, entry: 0.2023, mark: 0.202, upnl: -0.009, at_ms: 1_000 }
  const tiersFor = (s) => (s === 'ADAUSDT' ? ADA : null)

  // ADA at the venue's 0.2020: PnL -0.009, maintenance 0.0303. 80 XRP at 1.2491
  // is 99.928 of notional and 0.049964 of fee.
  //   (27.04478302 - 0.009 - 0.049964 - 0.0303 - 99.928) / (80 * 0.005 - 80) = 0.9167397
  // Without the 0.0303 it is 0.9163591, and the form showed 0.9163.
  it('counts the other position\'s maintenance, which the order form leaves out', () => {
    const { upnl, others } = crossBacking([ada], 'XRPUSDT', () => undefined, tiersFor)
    const order = { side: 'long', qty: 80, entry: 1.2491, tiers: XRP, wallet: WALLET, upnl }
    const lp = crossLiquidation({ ...order, others })
    expect(lp).toBeGreaterThanOrEqual(0.916739)
    expect(lp).toBeLessThan(0.916740)
    const form = crossLiquidation({ ...order, others: [] })
    expect(form).toBeGreaterThanOrEqual(0.916359)
    expect(form).toBeLessThan(0.916360)
  })

  // ADA's mark moved to 0.2012 while the balance sheet still had it at 0.2020:
  // PnL -0.033, maintenance 0.03018. 25 XRP at 1.2483 is 31.2075 of notional and
  // 0.01560375 of fee.
  //   (27.04478302 - 0.033 - 0.01560375 - 0.03018 - 31.2075) / (25 * 0.005 - 25) = 0.1705126
  // The terminal showed 0.1705. Without the 0.03018 it is 0.1692993, and the
  // form showed 0.1692.
  it('moves with the other position\'s live mark, not the polled one', () => {
    const live = (s) => (s === 'ADAUSDT' ? { mark: 0.2012, at_ms: 2_000 } : undefined)
    const { upnl, others } = crossBacking([ada], 'XRPUSDT', live, tiersFor)
    const order = { side: 'long', qty: 25, entry: 1.2483, tiers: XRP, wallet: WALLET, upnl }
    const lp = crossLiquidation({ ...order, others })
    expect(lp).toBeGreaterThanOrEqual(0.170512)
    expect(lp).toBeLessThan(0.170513)
    const form = crossLiquidation({ ...order, others: [] })
    expect(form).toBeGreaterThanOrEqual(0.169299)
    expect(form).toBeLessThan(0.169300)
  })
})

// The price an estimate is worked at, as the order form picks it.
//
// Read off the form on XRPUSDT (pricePrecision 4, tick 0.0001) and SOLUSDT
// (pricePrecision 4, tick 0.01): the Market tab at 25, 80 and 300 XRP and at
// 4 and 5 SOL, and the Limit and Stop Market tabs at a price either side of
// the book. Working back from each liquidation price gives the fill the form
// assumed.
describe('estimateEntry', () => {
  const XRP_BOOK = { bid: 1.2970, ask: 1.2971 }
  const SOL_BOOK = { bid: 100.41, ask: 100.42 }

  // 1.2971 * 1.0015 = 1.29904565, and 100.42 * 1.0015 = 100.57063.
  it('prices a market long 0.15% above the best ask, cut to the price precision', () => {
    expect(estimateEntry({ mode: 'market', side: 'long', price: 1.2971, quote: XRP_BOOK, precision: 4 }))
      .toBeCloseTo(1.2990, 10)
    expect(estimateEntry({ mode: 'market', side: 'long', price: 100.42, quote: SOL_BOOK, precision: 4 }))
      .toBeCloseTo(100.5706, 10)
  })

  // 1.2970 * 0.9985 = 1.2950545, and 100.41 * 0.9985 = 100.259385. SOL keeps
  // four places although it ticks in 0.01: cut to the tick, 100.25, the form's
  // short liquidation price came out a tick lower than it showed.
  it('prices a market short 0.15% below the best bid, cut to the price precision', () => {
    expect(estimateEntry({ mode: 'market', side: 'short', price: 1.2970, quote: XRP_BOOK, precision: 4 }))
      .toBeCloseTo(1.2950, 10)
    expect(estimateEntry({ mode: 'market', side: 'short', price: 100.41, quote: SOL_BOOK, precision: 4 }))
      .toBeCloseTo(100.2593, 10)
  })

  // A limit long at 1.3100 and a short at 1.2800 with the book at 1.2952, both
  // through the market, and a Stop Market at the same two prices: the form
  // worked every one at the price typed.
  it('prices a limit or a stop at its own price, through the market or not', () => {
    for (const mode of ['limit', 'stop']) {
      expect(estimateEntry({ mode, side: 'long', price: 1.31, quote: XRP_BOOK, precision: 4 })).toBe(1.31)
      expect(estimateEntry({ mode, side: 'short', price: 1.28, quote: XRP_BOOK, precision: 4 })).toBe(1.28)
    }
  })

  it('prices a market order at the live price while there is no book', () => {
    expect(estimateEntry({ mode: 'market', side: 'long', price: 1.2971, quote: null, precision: 4 })).toBe(1.2971)
    expect(estimateEntry({ mode: 'market', side: 'short', price: 1.2970, quote: { bid: 0, ask: 1.2971 }, precision: 4 }))
      .toBe(1.2970)
  })

  // 80 XRP on the Market tab, 27.04478302 in the cross wallet and -0.0330 of
  // PnL on the other cross position, whose maintenance the form leaves out.
  //   long at 1.2990:  (27.04478302 - 0.033 - 0.05196 - 103.92) / (0.4 - 80) = 0.9668364
  //   short at 1.2950: (27.04478302 - 0.033 - 0.0518 + 103.6) / (0.4 + 80) = 1.6238804
  // The form showed 0.9668 and 1.6238.
  it('lands a market order on the liquidation price the order form shows', () => {
    const XRP = [{ max_notional: 40_000, max_leverage: 100, mmr: 0.005 }]
    const order = { qty: 80, tiers: XRP, wallet: 27.04478302, upnl: -0.033 }
    const at = (side) => estimateEntry({ mode: 'market', side, price: 1.2971, quote: XRP_BOOK, precision: 4 })
    const long = crossLiquidation({ ...order, side: 'long', entry: at('long') })
    const short = crossLiquidation({ ...order, side: 'short', entry: at('short') })
    expect(long).toBeGreaterThanOrEqual(0.966836)
    expect(long).toBeLessThan(0.966837)
    expect(short).toBeGreaterThanOrEqual(1.623880)
    expect(short).toBeLessThan(1.623881)
  })
})

// The same account once the order went in: 25 XRP bought at market at 1.3060,
// 0.01632499 of fees, 27.02804597 left in the cross wallet, and the 30 ADA long
// from 0.2023 still open with its mark at 0.2022.
describe('a cross position the venue has opened', () => {
  const XRP = [{ max_notional: 40_000, max_leverage: 100, mmr: 0.005 }]
  const ADA = [{ max_notional: 10_000, max_leverage: 75, mmr: 0.005 }]
  const ada = { qty: 30, mark: 0.2022, upnl: -0.003, tiers: ADA }

  // The venue put the open position's liquidation at 0.2273481. Worked with ADA's
  // maintenance of 0.03033 taken off:
  //   (27.02804597 - 0.003 - 0.03033 - 32.65) / (25 * 0.005 - 25) = 0.2273481
  // Without it the answer is 0.2262. So the venue counts the other position's
  // maintenance, the way this estimate does and the order form does not, and
  // the estimate before the order, from the wallet before its fee, is the figure
  // the venue gave the position.
  it('estimates the order where the venue then liquidates the position', () => {
    const lp = crossLiquidation({
      side: 'long', qty: 25, entry: 1.306, tiers: XRP,
      wallet: 27.02804597 + 0.01632499, upnl: -0.003, others: [ada],
    })
    expect(lp).toBeCloseTo(0.2273481, 7)
  })

  // Adding 10 XRP at market with the best ask at 1.3064 and XRP's mark there:
  // the form's fill is 1.3083, the position becomes 35 at 1.30665714, the fee
  // is 0.0065415 on the add alone, and XRP's own PnL of 0.01 is in the blended
  // entry rather than counted again.
  //   (27.02804597 - 0.003 - 0.0065415 - 0.03033 - 45.733) / (35 * 0.005 - 35) = 0.5382570
  // The terminal showed 0.5383. Without ADA's maintenance it is 0.5373862, and
  // the form showed 0.5373.
  it('merges an add into the open position, and counts the other position\'s maintenance', () => {
    const order = {
      side: 'long', qty: 10, entry: 1.3083, tiers: XRP, wallet: 27.02804597,
      upnl: 0.01 - 0.003, held: { qty: 25, entry: 1.306, upnl: 0.01 },
    }
    const lp = crossLiquidation({ ...order, others: [ada] })
    expect(lp).toBeGreaterThanOrEqual(0.538257)
    expect(lp).toBeLessThan(0.538258)
    const form = crossLiquidation({ ...order, others: [] })
    expect(form).toBeGreaterThanOrEqual(0.537386)
    expect(form).toBeLessThan(0.537387)
  })
})

// Where an isolated position sits once its own margin changes.
//
// The position is already at the venue, so nothing here is estimated about the
// fill: the size, the entry and the margin are the exchange's own figures, and
// the only unknown is the margin the reader is about to add or take off. This
// is what the dialog shows before the transfer is sent.
describe('liquidationWithMargin', () => {
  // The same real position the estimate above is anchored on: 60 DOGE bought at
  // market on 10x isolated, which the venue holds with a wallet of 0.5021994
  // and liquidates at 0.07614495.
  const DOGE = [{ max_notional: 80_000, max_leverage: 75, mmr: 0.0065, cum: 0 }]
  const held = { side: 'long', qty: 60, entry: 0.08402, tiers: DOGE }

  it('hands back the venue\'s own figure for the margin the venue is holding', () => {
    expect(liquidationWithMargin({ ...held, wallet: 0.5021994 })).toBeCloseTo(0.07614495, 7)
  })

  // The definition, rather than the formula: a position is taken when what is
  // left of its equity is the maintenance margin its rung asks for. Worked
  // against the answer, so this checks the price means what it claims rather
  // than that two copies of one expression agree.
  it('puts the price where the equity left is the maintenance margin', () => {
    const wallet = 0.75
    const lp = liquidationWithMargin({ ...held, wallet })
    const equity = wallet + 60 * (lp - 0.08402)
    const maintenance = 60 * lp * 0.0065
    expect(equity).toBeCloseTo(maintenance, 9)
  })

  // What the control is for. Margin added buys room: a long is taken further
  // below the price and a short further above it.
  it('moves the price away as margin is added, and nearer as it is taken off', () => {
    const now = liquidationWithMargin({ ...held, wallet: 0.5021994 })
    expect(liquidationWithMargin({ ...held, wallet: 0.7521994 })).toBeLessThan(now)
    expect(liquidationWithMargin({ ...held, wallet: 0.2521994 })).toBeGreaterThan(now)

    const short = { side: 'short', qty: 60, entry: 0.08402, tiers: DOGE }
    const shortNow = liquidationWithMargin({ ...short, wallet: 0.5021994 })
    expect(liquidationWithMargin({ ...short, wallet: 0.7521994 })).toBeGreaterThan(shortNow)
    expect(liquidationWithMargin({ ...short, wallet: 0.2521994 })).toBeLessThan(shortNow)
  })

  // A dash rather than a number nobody can stand behind. The ladder is signed
  // at the venue, so a market whose rung is unknown has no honest answer, and
  // neither has a wallet that was never read.
  //
  // A margin of nothing is not one of these. It is a long liquidated a shade
  // above its own entry, which is what a position with nothing behind it means,
  // and the venue refuses the transfer that would create one anyway.
  it('has no answer without a ladder, or where the answer is not a price', () => {
    expect(liquidationWithMargin({ ...held, tiers: null, wallet: 0.75 })).toBe(0)
    expect(liquidationWithMargin({ ...held, wallet: undefined })).toBe(0)
    expect(liquidationWithMargin({ ...held, qty: 0, wallet: 0.75 })).toBe(0)
    // A long with more margin behind it than the position is worth cannot be
    // liquidated at a price above zero.
    expect(liquidationWithMargin({ ...held, wallet: 6 })).toBe(0)
  })
})

/**
 * A bar measured in price rather than in time.
 *
 * All of this is arithmetic on two numbers, what a market costs and what it
 * ticks in, and all of it decides how a chart is cut up. Getting it wrong
 * does not throw: it draws a bar every few seconds, or one every few days, on a
 * chart whose bar size cannot be read off the axis.
 */
import { describe, it, expect } from 'vitest'
import {
  isRangeTf,
  rangeTicks,
  defaultTicks,
  openingTicks,
  spanOptions,
  rangeSpanFor,
  spanCarriedTo,
  priceFrom,
  MAX_RANGE_TICKS,
} from '../src/features/chart/lib/rangespan.js'

// Two markets that are nothing alike, which is the whole problem this solves.
const BTC = { price: 77000, tick: 0.1 }
const XRP = { price: 1.4, tick: 0.0001 }
const ADA = { price: 0.21, tick: 0.0001 }
// The coarsest of them: one tick is 0.0125% of price, where one tick of BTCUSDT
// is 0.00013% of its. A bar sized on BTCUSDT lands between DOGEUSDT's ticks.
const DOGE = { price: 0.08, tick: 0.00001 }

describe('isRangeTf and rangeTicks', () => {
  it('reads a span', () => {
    expect(isRangeTf('400r')).toBe(true)
    expect(rangeTicks('400r')).toBe(400)
  })

  it('is not a clock timeframe', () => {
    for (const tf of ['5m', '1h', '1d', 'r', '0r', '-4r', '4.5r', '', null, undefined]) {
      expect(isRangeTf(tf), String(tf)).toBe(false)
      expect(rangeTicks(tf), String(tf)).toBe(0)
    }
  })
})

describe('defaultTicks', () => {
  // A fixed dollar figure cannot be the default: ten dollars is a fine bar on
  // BTCUSDT and is fifty times the entire price of ADA.
  it('is a fraction of price, so it travels between markets', () => {
    const btc = defaultTicks(BTC.price, BTC.tick) * BTC.tick
    const xrp = defaultTicks(XRP.price, XRP.tick) * XRP.tick
    expect(btc / BTC.price).toBeCloseTo(xrp / XRP.price, 3)
  })

  // Tick size is 0.00013% of price on BTCUSDT and 0.05% on ADAUSDT, so the same
  // fraction lands under a single tick on the coarse ones, and a one-tick bar
  // closes on almost every print.
  it('has a floor, so a coarse tick does not give a one-tick bar', () => {
    expect(defaultTicks(ADA.price, ADA.tick)).toBeGreaterThanOrEqual(10)
  })

  it('never exceeds what the server will accept', () => {
    expect(defaultTicks(1e9, 1e-8)).toBeLessThanOrEqual(MAX_RANGE_TICKS)
  })

  it('answers something usable for a market it cannot measure', () => {
    for (const [p, t] of [[0, 0.1], [77000, 0], [-1, -1], [NaN, NaN]]) {
      expect(defaultTicks(p, t), `${p}/${t}`).toBe(100)
    }
  })
})

describe('rangeSpanFor', () => {
  it('is a span when the market can be measured', () => {
    expect(rangeSpanFor(BTC, '5m')).toMatch(/^\d+r$/)
  })

  // A bar of the wrong height that the user has to notice and fix is worse than
  // a timeframe they can see is a timeframe.
  it('is the clock when it cannot', () => {
    expect(rangeSpanFor({ price: 0, tick: 0.1 }, '5m')).toBe('5m')
    expect(rangeSpanFor({ price: 77000, tick: 0 }, '5m')).toBe('5m')
    expect(rangeSpanFor(null, '5m')).toBe('5m')
  })
})

describe('spanCarriedTo', () => {
  // The reason this exists. A dollar is a rounding error on BTCUSDT and most of
  // a percent on XRPUSDT, so carrying the figure across gives one chart a bar
  // every few seconds and the other a bar every few days.
  //
  // $100 of BTCUSDT is 0.1299% of its price, which is $0.001818 of XRPUSDT at
  // 1.4, and the nearest bar XRPUSDT's own picker offers is $0.002.
  it('carries the fraction of price, not the number of ticks', () => {
    expect(spanCarriedTo('1000r', BTC, XRP, '5m')).toBe('20r')
  })

  // The bug this is: a range chart moved from BTCUSDT to DOGEUSDT opened on a
  // $0.00004 bar while the smallest span its picker offered was $0.0002, so
  // nothing in the menu was lit and the chart sat on a four-tick bar that
  // closes on almost every print. Carrying the fraction is right; landing
  // between the rungs of the menu it is carried onto is not.
  it('lands on a span the new market s own picker offers', () => {
    const pairs = [[BTC, DOGE], [DOGE, BTC], [BTC, XRP], [XRP, ADA], [ADA, BTC]]
    for (const [from, to] of pairs) {
      const got = spanCarriedTo(rangeSpanFor(from, '5m'), from, to, '5m')
      expect(spanOptions(to.price, to.tick).map((o) => o.ticks), `${from.price} to ${to.price}`)
        .toContain(rangeTicks(got))
    }
  })

  it('opens DOGEUSDT on the smallest bar it offers rather than under it', () => {
    // BTCUSDT opens at $40, which is 0.05195% of 77,000 and $0.0000416 of
    // DOGEUSDT at 0.08: below the $0.0002 bottom rung, so the bottom rung.
    expect(spanCarriedTo('400r', BTC, DOGE, '5m')).toBe('20r')
  })

  it('carries back the bar the other market was actually showing', () => {
    // $0.0002 is 0.25% of DOGEUSDT, which is $192.50 of BTCUSDT and rounds onto
    // the $200 rung. Not the $40 it left on: DOGEUSDT could not draw a bar that
    // fine, and what comes back is the bar that was on screen there.
    expect(spanCarriedTo('20r', DOGE, BTC, '5m')).toBe('2000r')
  })

  it('is nearly unchanged when the market is the same', () => {
    expect(spanCarriedTo('1000r', BTC, BTC, '5m')).toBe('1000r')
  })

  it('never exceeds the ceiling however far the two markets are apart', () => {
    const got = spanCarriedTo('90000r', BTC, { price: 1e6, tick: 1e-8 }, '5m')
    expect(rangeTicks(got)).toBeLessThanOrEqual(MAX_RANGE_TICKS)
  })

  it('is at least one tick, so a span never rounds away to nothing', () => {
    const got = spanCarriedTo('1r', { price: 1e6, tick: 1e-8 }, BTC, '5m')
    expect(rangeTicks(got)).toBeGreaterThanOrEqual(1)
  })

  // The market being moved to has no book open yet, the subscription follows
  // the change rather than preceding it.
  it('falls back to the new market s own default when the old cannot be measured', () => {
    expect(spanCarriedTo('1000r', { price: 0, tick: 0 }, BTC, '5m'))
      .toBe(rangeSpanFor(BTC, '5m'))
  })

  it('falls back the same way when the new one cannot be measured', () => {
    expect(spanCarriedTo('1000r', BTC, { price: 0, tick: 0 }, '5m')).toBe('5m')
  })

  it('falls back when neither can', () => {
    expect(spanCarriedTo('1000r', null, null, '5m')).toBe('5m')
  })

  // A clock timeframe has no ticks to carry.
  it('falls back when what is being carried is not a span', () => {
    expect(spanCarriedTo('5m', BTC, XRP, '15m')).toBe(rangeSpanFor(XRP, '15m'))
  })
})

describe('spanOptions', () => {
  it('offers a ladder of round figures', () => {
    const got = spanOptions(BTC.price, BTC.tick)
    expect(got.length).toBeGreaterThan(0)
    for (const o of got) {
      expect(o.ticks).toBeGreaterThanOrEqual(1)
      expect(o.ticks).toBeLessThanOrEqual(MAX_RANGE_TICKS)
    }
  })

  it('climbs, so the smallest rung is about the default bar', () => {
    const got = spanOptions(BTC.price, BTC.tick).map((o) => o.ticks)
    expect(got).toEqual([...got].sort((a, b) => a - b))
  })

  // Pinned as it is rather than as the guard inside it reads. spanOptions
  // opens by returning an empty list when its base is not positive, and the
  // base cannot be anything else: defaultTicks
  // floors at 100 and the tick multiplier floors at 1, so the branch is
  // unreachable. What an unsized market actually gets is a ladder of tick
  // counts, which ChartPane then labels with a currency it has no rate for,
  // visible only in the first second of a cold load, before the instrument
  // arrives.
  it('answers in ticks for a market it cannot size, rather than nothing', () => {
    const got = spanOptions(0, 0)
    expect(got.map((o) => o.ticks)).toEqual([200, 500, 1000, 2000, 5000])
    expect(got.every((o) => o.money === o.ticks)).toBe(true)
  })
})

describe('priceFrom', () => {
  it('is the middle of the book when there is one', () => {
    expect(priceFrom({ bid: 100, ask: 102 }, { last: 5 })).toBe(101)
  })

  // What makes a span survive a change of symbol: the new market has no book
  // yet, but the watchlist has been carrying its price all along.
  it('falls back to the watchlist', () => {
    expect(priceFrom(undefined, { last: 5 })).toBe(5)
    expect(priceFrom({ bid: 0, ask: 0 }, { last: 5 })).toBe(5)
  })

  it('is zero when neither has arrived, which every caller reads as cannot size', () => {
    expect(priceFrom(undefined, undefined)).toBe(0)
    expect(priceFrom({ bid: 100 }, null)).toBe(0)
  })
})

describe('openingTicks', () => {
  // The bug this is: BTCUSDT around 79,200 opened at $39.60 while the smallest
  // span the menu offered was $40, so the chart was on a bar nobody could have
  // chosen and nothing in the list was lit.
  const markets = [BTC, XRP, ADA, { price: 79200, tick: 0.1 }, { price: 3.7, tick: 0.001 }]

  it('is a rung of the menu, on every market', () => {
    for (const m of markets) {
      const offered = spanOptions(m.price, m.tick).map((o) => o.ticks)
      expect(offered, `${m.price}/${m.tick}`).toContain(openingTicks(m.price, m.tick))
    }
  })

  it('is the smallest rung, so the menu only ever offers slower bars', () => {
    for (const m of markets) {
      const first = spanOptions(m.price, m.tick)[0].ticks
      expect(openingTicks(m.price, m.tick), `${m.price}/${m.tick}`).toBe(first)
    }
  })

  it('opens BTCUSDT at the forty dollars the menu offers', () => {
    expect(openingTicks(79200, 0.1) * 0.1).toBeCloseTo(40, 6)
  })

  it('stays within what the server will accept', () => {
    expect(openingTicks(1e9, 1e-8)).toBeLessThanOrEqual(MAX_RANGE_TICKS)
  })
})

describe('rangeSpanFor lands on the menu', () => {
  it('opens a chart on a span its own picker offers', () => {
    for (const m of [BTC, XRP, ADA]) {
      const opened = rangeTicks(rangeSpanFor(m, '5m'))
      expect(spanOptions(m.price, m.tick).map((o) => o.ticks), String(m.price))
        .toContain(opened)
    }
  })
})

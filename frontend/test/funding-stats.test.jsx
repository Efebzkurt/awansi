import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import FundingStats from '../src/features/market/FundingStats.jsx'
import {
  apart, fundingBars, marketStats, meanRate, short, signedPct, whoPays, yearly,
} from '../src/features/market/marketStats.js'
import { marksWanted } from '../src/features/market/useSeries.js'

vi.mock('../src/shared/api/market.js', () => ({ loadSymbols: () => Promise.resolve([]) }))

// The settled history the widget would fetch, set per test.
const HOUR = 3600000
const history = { events: null }
vi.mock('../src/features/market/funding.js', () => ({ useFundingHistory: () => history.events }))

// The frame Hyperliquid sent for BTC, as the daemon passes it on.
const BTC = {
  symbol: 'BTCUSDC',
  rate: 0.0000125,
  interval_h: 1,
  next_ms: Date.now() + 23 * 60_000,
  mark: 83650,
  oracle: 83668.1,
  open_interest: 35061.70814,
  day_volume: 2916162655.85,
  prev_day: 83382,
  at_ms: Date.now(),
}

describe('the funding figures', () => {
  it('reads an hourly rate as a yearly one, and refuses without an interval', () => {
    expect(yearly(0.0000125, 1)).toBeCloseTo(0.1095)
    expect(yearly(0.0001, 8)).toBeCloseTo(0.1095)
    expect(Number.isNaN(yearly(0.0001, 0))).toBe(true)
  })

  it('says who pays', () => {
    expect(whoPays(0.0001)).toBe('Longs pay shorts')
    expect(whoPays(-0.0001)).toBe('Shorts pay longs')
    expect(whoPays(0)).toBe('Nobody pays')
  })

  it('writes amounts short and percentages signed', () => {
    expect(short(2916162655.85)).toBe('2.92B')
    expect(short(35061.7)).toBe('35.1K')
    expect(short(456_700_000)).toBe('456.7M')
    expect(signedPct(apart(83650, 83668.1), 3)).toBe('-0.022%')
    expect(signedPct(NaN)).toBe('-')
  })

  it('prices open interest at the mark', () => {
    const s = marketStats(BTC)
    expect(s.oiValue).toBeCloseTo(35061.70814 * 83650)
    expect(s.dayChange).toBeCloseTo(83650 / 83382 - 1)
    expect(marketStats(null)).toBeNull()
  })
})

describe('the funding history', () => {
  const now = Date.UTC(2026, 10, 19, 12, 30)

  it('keeps what fell in the window, one bar per bucket, in order', () => {
    const events = [
      { t: now - 30 * HOUR, r: 0.0001 },
      { t: now - 2 * HOUR, r: 0.00002 },
      { t: now - 1 * HOUR, r: -0.00001 },
      { t: now - 3 * HOUR, r: 0.00003 },
      { t: now + HOUR, r: 0.5 },
    ]
    const bars = fundingBars(events, now, 1, 1)
    expect(bars.map((b) => b.rate)).toEqual([0.00003, 0.00002, -0.00001])
    expect(fundingBars(null, now, 1)).toBeNull()
    expect(fundingBars([], now, 1)).toEqual([])
  })

  it('folds settlements into wider buckets and weights the mean by them', () => {
    const start = Date.UTC(2026, 10, 19, 0)
    const events = [0, 1, 2, 3].map((h) => ({ t: start + h * HOUR + 30, r: h * 0.00001 }))
    const bars = fundingBars(events, start + 5 * HOUR, 1, 4)
    expect(bars).toHaveLength(1)
    expect(bars[0].n).toBe(4)
    expect(bars[0].rate).toBeCloseTo(0.000015)
    expect(meanRate([{ rate: 0.001, n: 3 }, { rate: 0, n: 1 }])).toBeCloseTo(0.00075)
    expect(Number.isNaN(meanRate([]))).toBe(true)
  })
})

describe('which markets ride the mark board', () => {
  it('adds the funding market when nothing feeds it', () => {
    expect(marksWanted([{ symbol: 'BTCUSDC' }], [], 'BTCUSDC', 'SOLUSDC')).toEqual(['SOLUSDC'])
  })

  it('leaves it to the chart or the book when one holds it', () => {
    expect(marksWanted([{ symbol: 'SOLUSDC' }], [], 'BTCUSDC', 'SOLUSDC')).toEqual([])
    expect(marksWanted([{ symbol: 'BTCUSDC' }], [], 'SOLUSDC', 'SOLUSDC')).toEqual([])
  })

  it('keeps the positions nobody charts, once each', () => {
    expect(marksWanted([], [{ symbol: 'ETHUSDC' }], '', 'ETHUSDC')).toEqual(['ETHUSDC'])
    expect(marksWanted([], [], '', '')).toEqual([])
  })
})

describe('the funding widget', () => {
  afterEach(() => {
    cleanup()
    history.events = null
  })

  const draw = (funding) => render(
    <FundingStats
      frame={{ id: 'funding', title: 'Funding & open interest' }}
      symbol="BTCUSDC"
      setSymbol={() => {}}
      venue="hyperliquid"
      watch={[]}
      funding={funding}
      inst={{ price_dp: 1, base: 'BTC' }}
    />,
  ).container

  it('draws the rate, who pays, and the market under it', () => {
    const c = draw(BTC)
    expect(c.querySelector('.fstat-rate')).toHaveTextContent('+0.0013%')
    expect(c.querySelector('.fstat-head')).toHaveTextContent('Funding rate (1h)')
    expect(c.querySelector('.fstat-head')).toHaveTextContent('+10.95% a year')
    expect(c.querySelector('.fstat-head')).toHaveTextContent('Longs pay shorts')
    expect(c.querySelector('.fstat-next')).toHaveTextContent(/Next charge in \d+m \d\ds/)
    const facts = c.querySelector('.fstat-facts').textContent
    expect(facts).toContain('35.1K BTC')
    expect(facts).toContain('$2.93B')
    expect(facts).toContain('83,650.0')
    expect(facts).toContain('-0.022%')
    expect(facts).toContain('$2.92B')
    // Says which figure moved over the day: the price, not the funding rate.
    expect(facts).toContain('Price (24h)')
    expect(facts).toContain('Volume (24h)')
  })

  it('draws the settled history with the quoted rate after it', () => {
    const now = Date.now()
    history.events = Array.from({ length: 48 }, (_, i) => ({
      t: now - (48 - i) * HOUR + 1000,
      r: i < 24 ? 0.00002 : -0.00001,
    }))
    const c = draw(BTC)
    expect(c.querySelectorAll('.fstat-bar:not(.next)')).toHaveLength(48)
    expect(c.querySelectorAll('.fstat-bar.above:not(.next)')).toHaveLength(24)
    expect(c.querySelectorAll('.fstat-bar.below:not(.next)')).toHaveLength(24)
    expect(c.querySelector('.fstat-bar.next')).toHaveClass('above')
    expect(c.querySelector('.fstat-read')).toHaveTextContent('Last 3 days, average+0.0005%')
  })

  // A positive rate costs longs and pays shorts, so green would be good news
  // to only one side. Nothing funding wears the up or down colour, either
  // sign; the mark against the oracle and the day's change still do.
  it('never colours funding green or red', () => {
    const now = Date.now()
    history.events = [0.00002, -0.00001].map((r, i) => ({ t: now - (2 - i) * HOUR, r }))
    for (const rate of [0.00003, -0.00003]) {
      const c = draw({ ...BTC, rate })
      const toned = [...c.querySelectorAll('.fstat-head .up, .fstat-head .down, .fstat-hist .up, .fstat-hist .down')]
      expect(toned).toEqual([])
      expect(c.querySelector('.fstat-rate')).not.toHaveClass('up', 'down')
      expect(c.querySelector('.fstat-facts .down')).not.toBeNull()
      cleanup()
    }
  })

  it('leaves the history out where the venue keeps none', () => {
    history.events = []
    const c = draw(BTC)
    expect(c.querySelector('.fstat-hist')).toBeNull()
    expect(c.querySelector('.fstat-facts')).not.toBeNull()
  })

  it('says it is waiting before the first frame', () => {
    const c = draw(undefined)
    expect(c.querySelector('.empty-state')).toHaveTextContent('No funding data for BTCUSDC yet.')
    expect(c.querySelector('.fstat-facts')).toBeNull()
  })
})

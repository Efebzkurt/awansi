import { describe, expect, it } from 'vitest'
import { maxDrawdown, positionSize, shortUsd, sizeCuts, streaks, tierOf, tradeStats } from '../src/features/profile/recap.js'

// A closed position as /api/history/positions lists it, sized by its peak.
const pos = (symbol, size, pnl) => ({ symbol, max_qty: '1', closed_qty: '1', entry_price: String(size), realized_pnl: String(pnl) })

describe('how big a position was', () => {
  it('is its peak at the entry price', () => {
    expect(positionSize({ max_qty: '0.5', closed_qty: '0.2', entry_price: '80000' })).toBe(40000)
  })

  it('takes a short\'s size as positive', () => {
    expect(positionSize({ max_qty: '-2', entry_price: '10' })).toBe(20)
  })

  it('is nothing when the row cannot say', () => {
    expect(positionSize({ max_qty: '', closed_qty: '', entry_price: '10' })).toBeNull()
  })
})

describe('short sizes', () => {
  it('writes them to three figures, and to the cent under a thousand', () => {
    expect(shortUsd(11.264)).toBe('$11.26')
    expect(shortUsd(79)).toBe('$79')
    expect(shortUsd(500)).toBe('$500')
    expect(shortUsd(2500)).toBe('$2.5K')
    expect(shortUsd(13456)).toBe('$13.5K')
    expect(shortUsd(1200000)).toBe('$1.2M')
  })
})

describe('the four sizes of position', () => {
  it("are drawn from the account's own sizes, a quarter of its positions each", () => {
    const small = [100, 200, 300, 400, 500, 600, 700, 800]
    const large = small.map((s) => s * 100)
    expect(sizeCuts(small)).toEqual([200, 400, 600])
    expect(sizeCuts(large)).toEqual([20000, 40000, 60000])
    const counts = [0, 0, 0, 0]
    for (const s of small) counts[tierOf(s, sizeCuts(small))] += 1
    expect(counts).toEqual([2, 2, 2, 2])
  })

  it('keep positions of one size in one tier', () => {
    const sizes = [100, 100, 100, 100, 100, 900]
    const cuts = sizeCuts(sizes)
    const tiers = new Set(sizes.filter((s) => s === 100).map((s) => tierOf(s, cuts)))
    expect(tiers.size).toBe(1)
    expect(tierOf(900, cuts)).toBe(3)
  })

  it('are none when nothing has a size', () => {
    expect(sizeCuts([])).toEqual([])
    expect(sizeCuts([0, -5])).toEqual([])
  })
})

describe('the positions in a period', () => {
  const positions = [
    pos('BTCUSDC', 8000, 300),
    pos('ETHUSDC', 9000, -600),
    pos('BTCUSDC', 12000, 200),
    pos('SOLUSDC', 14000, -100),
    pos('BTCUSDC', 30000, 900),
    pos('ETHUSDC', 40000, 0),
  ]
  const s = tradeStats(positions)

  it('counts a win rate over the positions that won or lost, an even one in neither', () => {
    expect(s.wins).toBe(3)
    expect(s.winRate).toBe(60)
  })

  it('averages the realized PnL over every position', () => {
    expect(s.avg).toBe(700 / 6)
  })

  it('names the largest position, the biggest win and the biggest loss', () => {
    expect(s.largest).toMatchObject({ symbol: 'ETHUSDC', size: 40000 })
    expect(s.bestWin).toMatchObject({ symbol: 'BTCUSDC', pnl: 900 })
    expect(s.worstLoss).toMatchObject({ symbol: 'ETHUSDC', pnl: -600 })
  })

  it('averages the winners and the losers apart, and weighs one against the other', () => {
    expect(s.avgWin).toBe(1400 / 3)
    expect(s.avgLoss).toBe(-350)
    expect(s.profitFactor).toBe(2)
    // Money in and out: every position's size at entry, and that plus the 700 they made.
    expect(s.putIn).toBe(113000)
    expect(s.gotBack).toBe(113700)
    expect(s.losses).toBe(2)
    expect(s.even).toBe(1)
  })

  it("splits what was made into four sizes, with each one's return on the size in it", () => {
    expect(s.tiers.map((t) => t.name)).toEqual(['Small', 'Medium', 'Large', 'Largest'])
    expect(s.tiers.map((t) => t.count)).toEqual([2, 1, 2, 1])
    expect(s.tiers.map((t) => t.pnl)).toEqual([-300, 200, 800, 0])
    expect(s.tiers[0]).toMatchObject({ range: '$8K to $9K', wins: 1 })
    expect(s.tiers[3].range).toBe('$40K')
    expect(s.tiers[0].roi).toBeCloseTo((-300 / 17000) * 100)
  })

  it('sets the win rate against the one that breaks even with these averages', () => {
    // An average win of 466.67 against an average loss of 350 breaks even at
    // 350 / 816.67 of the positions won.
    expect(s.breakEven).toBeCloseTo((350 / (1400 / 3 + 350)) * 100)
    expect(s.winLoss).toBeCloseTo(1400 / 3 / 350)
  })

  it('reads returns on size: the whole period, the winners, and the best single payout', () => {
    expect(s.roi).toBeCloseTo((700 / 113000) * 100)
    expect(s.winPays).toBeCloseTo((1400 / 50000) * 100)
    expect(s.bestPayout).toMatchObject({ symbol: 'BTCUSDC', pnl: 300, size: 8000 })
    expect(s.bestPayout.payout).toBeCloseTo(3.75)
  })

  it('sizes the positions: average, median and smallest', () => {
    expect(s.sizes.average).toBeCloseTo(113000 / 6)
    expect(s.sizes.median).toBe(13000)
    expect(s.sizes.smallest).toBe(8000)
  })

  it('sums the local days positions closed on, and the days of the week', () => {
    const on = (y, m, d, pnl) => ({ ...pos('BTCUSDC', 1000, pnl), closed_ms: new Date(y, m, d, 12).getTime() })
    // Monday 26 Oct twice, Tuesday 27 Oct, and Monday 2 Nov.
    const t = tradeStats([on(2026, 9, 26, 100), on(2026, 9, 26, -30), on(2026, 9, 27, -50), on(2026, 10, 2, 20)])
    expect(t.days).toMatchObject({ count: 3, green: 2, red: 1 })
    expect(t.days.best).toMatchObject({ day: new Date(2026, 9, 26).getTime(), pnl: 70 })
    expect(t.days.worst.pnl).toBe(-50)
    expect(t.days.average).toBeCloseTo(40 / 3)
    expect(t.days.perDay).toBeCloseTo(4 / 3)
    expect(t.days.busiest).toMatchObject({ day: new Date(2026, 9, 26).getTime(), count: 2 })
    expect(t.weekdays[0]).toMatchObject({ name: 'Mon', count: 3, wins: 2, pnl: 90 })
    expect(t.weekdays[1]).toMatchObject({ name: 'Tue', count: 1, wins: 0, pnl: -50 })
    expect(t.weekdays.slice(2).every((w) => w.count === 0)).toBe(true)
    // Streaks read in the order they closed, whatever order the rows came in.
    expect(tradeStats([on(2026, 10, 2, 20), on(2026, 9, 27, -50)]).current).toBe(1)
  })

  it('has no win, no loss and no tiers when nothing closed', () => {
    const none = tradeStats([])
    expect(none).toMatchObject({ count: 0, winRate: null, avg: null, profitFactor: null, putIn: null, gotBack: null, largest: null, bestWin: null, worstLoss: null, bestPayout: null, breakEven: null, drawdown: 0, current: 0, tiers: [] })
  })
})

describe('runs and falls, in the order positions closed', () => {
  it('counts the longest runs of wins and of losses, an even one breaking either', () => {
    expect(streaks([1, 2, -1, 0, 3, 3, 3])).toEqual({ current: 3, longestWin: 3, longestLoss: 1 })
    expect(streaks([1, -1, -2])).toEqual({ current: -2, longestWin: 1, longestLoss: 2 })
    expect(streaks([1, 0])).toEqual({ current: 0, longestWin: 1, longestLoss: 0 })
  })

  it('measures the drawdown as the largest fall from a high, from zero', () => {
    expect(maxDrawdown([100, -30, -20, 40])).toBe(50)
    expect(maxDrawdown([-10, -5, 30])).toBe(15)
    expect(maxDrawdown([5, 5])).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { dailyPnl, dayKey, dayRecap, monthGrid, total, valueAt, weekDays } from '../src/features/profile/calendar.js'
import { periodChange } from '../src/features/profile/portfolio.js'

// Local times, so the days are the reader's days whatever zone the suite runs in.
const at = (y, m, d, h = 0) => new Date(y, m - 1, d, h).getTime()

describe('what the account made on each day', () => {
  // A position opened on the 2nd and held: the series moves on each day it is
  // open, and each day keeps its own move rather than the day it closed.
  const port = {
    all: { pnl: [[at(2026, 10, 2, 9), '0'], [at(2026, 10, 2, 20), '5'], [at(2026, 10, 3, 18), '2'], [at(2026, 10, 4, 12), '7']] },
  }

  it('counts each day as the change across it', () => {
    const pnl = dailyPnl(port, at(2026, 10, 4, 23))
    expect(pnl.get('2026-10-02')).toBe(5)
    expect(pnl.get('2026-10-03')).toBe(-3)
    expect(pnl.get('2026-10-04')).toBe(5)
  })

  it('leaves out the days before the first reading and the days to come', () => {
    const pnl = dailyPnl(port, at(2026, 10, 4, 23))
    expect(pnl.has('2026-10-01')).toBe(false)
    expect(pnl.has('2026-10-05')).toBe(false)
  })

  // Every window counts from zero at its own start. The week's numbers are not
  // the all-time numbers, and a day read from it must not mix the two.
  it('reads a day from one window, the finest that covers it', () => {
    const p = {
      all: { pnl: [[at(2026, 10, 1, 9), '0'], [at(2026, 10, 3, 12), '100']] },
      week: { pnl: [[at(2026, 10, 2, 0), '0'], [at(2026, 10, 3, 6), '4'], [at(2026, 10, 3, 20), '9']] },
    }
    const pnl = dailyPnl(p, at(2026, 10, 3, 23))
    expect(pnl.get('2026-10-03')).toBe(9)
  })

  it('has nothing to say about an account with no history', () => {
    expect(dailyPnl({}).size).toBe(0)
    expect(dailyPnl(null).size).toBe(0)
  })
})

describe('the calendar\'s days', () => {
  it('runs a week Monday to Sunday', () => {
    const days = weekDays(new Date(2026, 9, 30))
    expect(days.map(dayKey)).toEqual([
      '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01',
    ])
  })

  it('lays a month out in whole weeks, marking the days either side', () => {
    const rows = monthGrid(new Date(2026, 9, 15))
    expect(rows).toHaveLength(5)
    expect(dayKey(rows[0][0].day)).toBe('2026-09-28')
    expect(rows[0][0].out).toBe(true)
    expect(rows[0][3].out).toBe(false)
  })

  it('adds up only the days on record', () => {
    const pnl = new Map([['2026-10-02', 5], ['2026-10-03', -3]])
    expect(total(weekDays(new Date(2026, 9, 2)), pnl)).toBe(2)
    expect(total(weekDays(new Date(2026, 9, 20)), pnl)).toBeNull()
  })
})

describe('what the account was worth at a moment', () => {
  const port = {
    week: { value: [[at(2026, 10, 3, 0), '120'], [at(2026, 10, 3, 12), '130']] },
    all: { value: [[at(2026, 10, 1, 9), '100'], [at(2026, 10, 2, 9), '110']] },
  }

  it('reads the finest window that reaches back to it', () => {
    expect(valueAt(port, at(2026, 10, 3, 6))).toBe(120)
    expect(valueAt(port, at(2026, 10, 2, 0))).toBe(100)
  })

  it('takes the first reading for a moment before the account had one', () => {
    expect(valueAt(port, at(2026, 9, 30))).toBe(100)
  })

  it('measures from the first deposit when the account was empty at the time', () => {
    const empty = { all: { value: [[at(2026, 10, 1, 9), '0'], [at(2026, 10, 1, 15), '0'], [at(2026, 10, 1, 18), '50']] } }
    expect(valueAt(empty, at(2026, 10, 1, 12))).toBe(50)
    expect(valueAt({ all: { value: [[at(2026, 10, 1, 9), '0']] } }, at(2026, 10, 1, 12))).toBeNull()
  })

  it('is nothing when nothing was ever read', () => {
    expect(valueAt({}, at(2026, 10, 3))).toBeNull()
  })
})

describe('a day in four figures', () => {
  const positions = [{ realized_pnl: '12.5' }, { realized_pnl: '-4' }, { realized_pnl: '2.5' }, { realized_pnl: '-1' }, { realized_pnl: '' }]
  const trades = [
    { quote_qty: '1000', price: '100', qty: '10' },
    { quote_qty: '', price: '50', qty: '-4' },
  ]

  it('adds the winners and the losers apart', () => {
    const r = dayRecap({ positions })
    expect(r.profit).toBe(15)
    expect(r.loss).toBe(-5)
  })

  it('counts every fill at its notional, from price and size where the venue sent no quote', () => {
    expect(dayRecap({ trades }).volume).toBe(1200)
  })

  it('writes the balance change as a share of what the day began with', () => {
    expect(dayRecap({ change: 5, start: 200 }).pct).toBe(2.5)
    expect(dayRecap({ change: -3, start: 0 }).pct).toBeNull()
    expect(dayRecap({ change: null, start: 200 }).pct).toBeNull()
  })
})

describe('a period\'s move as a share', () => {
  it('is the move over what the account held when the period began', () => {
    expect(periodChange({ value: [[1, '200'], [2, '210']], pnl: [[1, '0'], [2, '10']] }).pct).toBe(5)
  })

  // The all-time window starts before the first deposit, at nothing at all.
  it('is measured from the first deposit when the period began empty', () => {
    expect(periodChange({ value: [[1, '0'], [2, '50'], [3, '55']], pnl: [[1, '0'], [3, '5']] }).pct).toBe(10)
  })

  it('has none when the account never held anything', () => {
    expect(periodChange({ value: [[1, '0']], pnl: [[1, '0'], [2, '1']] }).pct).toBeNull()
  })
})

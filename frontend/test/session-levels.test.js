/**
 * The venue's session levels: prior day, week and month, today's open, and the
 * pivots read from them.
 *
 * Every figure here is the venue's own candle or a fold of whole ones, so what
 * is tested is the bookkeeping around them: which bar counts as finished, which
 * month a day belongs to on a venue whose day does not start at UTC midnight,
 * and that a month with a day missing is refused rather than drawn short.
 */
import { describe, expect, it } from 'vitest'
import {
  lastClosed, running, priorMonth, monthOf, sessionLevels,
} from '../src/features/market/priorday.js'
import { levelRows } from '../src/features/chart/lib/levels.js'
import { pivots } from '../src/features/chart/lib/indicators.js'

const DAY = 86400000
const utc = (y, m, d, h = 0) => Date.UTC(y, m - 1, d, h)

// Daily bars from `from` for `count` days, each one a little higher than the
// last so every day's figures are different and a mix-up shows.
function days(from, count, offsetH = 0) {
  const out = []
  for (let k = 0; k < count; k++) {
    const base = 100 + k
    out.push({
      t: from + k * DAY + offsetH * 3600000,
      o: base, h: base + 5, l: base - 5, c: base + 1,
    })
  }
  return out
}

describe('the last finished bar', () => {
  const bars = days(utc(2026, 9, 20), 5) // 20th to 24th
  const now = utc(2026, 9, 24, 13)

  it('skips the day still running', () => {
    const got = lastClosed(bars, DAY, now)
    expect(got.openMS).toBe(utc(2026, 9, 23))
    expect(got).toMatchObject({ open: 103, high: 108, low: 98, close: 104 })
  })

  it('takes the running day as today, and its open as the daily open', () => {
    expect(running(bars, DAY, now)).toMatchObject({ openMS: utc(2026, 9, 24), open: 104 })
  })

  it('has no daily open before the venue has opened the day', () => {
    expect(running(bars.slice(0, 4), DAY, now)).toBeNull()
  })

  it('refuses a bar with a price missing rather than drawing a zero', () => {
    const broken = bars.map((b) => ({ ...b }))
    broken[3].c = 0
    expect(lastClosed(broken, DAY, now)).toBeNull()
  })
})

describe('which month a day is in', () => {
  it('reads a UTC day by its date', () => {
    expect(monthOf(utc(2026, 8, 31))).toBe('2026-08')
    expect(monthOf(utc(2026, 9, 1))).toBe('2026-09')
  })

  // A day cut at 16:00 UTC, as some venues do, for the 1st of September opens
  // on the 31st of August. Its open is in the wrong month; the middle of it is not.
  it('reads a day cut at 16:00 UTC by the date it is in Hong Kong', () => {
    expect(monthOf(utc(2026, 8, 31, 16))).toBe('2026-09')
    expect(monthOf(utc(2026, 8, 30, 16))).toBe('2026-08')
  })
})

describe('the prior month, folded from daily bars', () => {
  // All of August and September to the 24th, which is what the hook fetches.
  const bars = days(utc(2026, 8, 1), 55)
  const now = utc(2026, 9, 24, 13)

  it('is the whole of the previous month', () => {
    const got = priorMonth(bars, DAY, now)
    // August is days 0 to 30 of the series.
    expect(got).toMatchObject({
      month: '2026-08',
      openMS: utc(2026, 8, 1),
      open: 100,
      high: 130 + 5,
      low: 100 - 5,
      close: 130 + 1,
    })
  })

  it('is refused with a day missing, because the high may have been that day', () => {
    const holed = bars.filter((b) => b.t !== utc(2026, 8, 15))
    expect(priorMonth(holed, DAY, now)).toBeNull()
  })

  it('does not count a duplicated day twice or let it stand in for a missing one', () => {
    const doubled = bars.filter((b) => b.t !== utc(2026, 8, 15))
    doubled.push({ ...bars[0] })
    expect(priorMonth(doubled, DAY, now)).toBeNull()
  })

  it('turns over on the first, once the new month has begun', () => {
    const early = days(utc(2026, 8, 1), 32) // to 1 September
    const got = priorMonth(early, DAY, utc(2026, 9, 1, 3))
    expect(got.month).toBe('2026-08')
  })

  it('still knows the month when the venue has not opened today', () => {
    // The bars stop at 31 August; it is already 1 September.
    const got = priorMonth(days(utc(2026, 8, 1), 31), DAY, utc(2026, 9, 1, 0) + 60000)
    expect(got?.month).toBe('2026-08')
  })

  it('folds a month cut at 16:00 UTC by Hong Kong dates', () => {
    // Days opening at 16:00 UTC, from the one that is 1 August in Hong Kong.
    const late = days(utc(2026, 7, 31, 16), 55)
    const got = priorMonth(late, DAY, utc(2026, 9, 24, 3))
    expect(got.month).toBe('2026-08')
    expect(got.openMS).toBe(utc(2026, 7, 31, 16))
    expect(got.close).toBe(130 + 1)
  })
})

describe('session levels together', () => {
  const now = utc(2026, 9, 24, 13)
  const daily = { bars: days(utc(2026, 8, 1), 55), step_ms: DAY }
  const weekly = {
    bars: [
      { t: utc(2026, 9, 14), o: 1, h: 3, l: 0.5, c: 2 },
      { t: utc(2026, 9, 21), o: 2, h: 4, l: 1.5, c: 3 },
    ],
    step_ms: 7 * DAY,
  }

  it('reads the week from the venue weekly candle, skipping the one running', () => {
    const got = sessionLevels(daily, weekly, now)
    expect(got.week.openMS).toBe(utc(2026, 9, 14))
    expect(got.day.openMS).toBe(utc(2026, 9, 23))
    expect(got.today.openMS).toBe(utc(2026, 9, 24))
    expect(got.month.month).toBe('2026-08')
  })

  it('draws nothing it was not given', () => {
    expect(sessionLevels(null, null, now)).toEqual({ day: null, today: null, week: null, month: null })
  })
})

describe('the rows the level strip is handed', () => {
  const session = {
    day: { high: 110, low: 90, close: 104, open: 95 },
    week: { high: 130, low: 70, close: 100, open: 80 },
    month: { high: 150, low: 50, close: 120, open: 60 },
    today: { open: 104.5 },
  }
  const off = {
    pdhl: { on: false }, pwhl: { on: false }, pmhl: { on: false },
    dopen: { on: false }, piv: { on: false, anchor: 'day' },
  }
  const labels = (rows) => rows.map((r) => r[1])

  it('is empty with everything off', () => {
    expect(levelRows(session, off, '#999')).toEqual([])
  })

  it('names each pair and gives the prices the venue did', () => {
    const rows = levelRows(session, { ...off, pwhl: { on: true, colour: '#a', colourLow: '#b' } }, '#999')
    expect(rows).toEqual([
      ['pwhl.high', 'PWH', 130, '#a'],
      ['pwhl.low', 'PWL', 70, '#b'],
    ])
  })

  it('gives the daily open from the day in progress', () => {
    const rows = levelRows(session, { ...off, dopen: { on: true } }, '#999')
    expect(rows).toEqual([['dopen', 'DO', 104.5, '#999']])
  })

  it('reads the pivots from the period asked for', () => {
    for (const anchor of ['day', 'week', 'month']) {
      const rows = levelRows(session, { ...off, piv: { on: true, anchor } }, '#999')
      expect(labels(rows)).toEqual(['R3', 'R2', 'R1', 'P', 'S1', 'S2', 'S3'])
      expect(rows.find((r) => r[1] === 'P')[2]).toBeCloseTo(pivots(session[anchor]).p, 9)
    }
  })

  it('draws no pivots from a period the venue has not answered for', () => {
    const rows = levelRows({ ...session, month: null }, { ...off, piv: { on: true, anchor: 'month' } }, '#999')
    expect(rows).toEqual([])
  })

  it('is empty without a session at all', () => {
    expect(levelRows(null, { ...off, pdhl: { on: true } }, '#999')).toEqual([])
  })
})

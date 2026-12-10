import { describe, expect, it } from 'vitest'
import { applyBar, fromHistory } from '../src/features/market/series.ts'

// A feed the daemon has only just started has not seeded its forming candle
// from REST yet, so the first one it publishes is built from the trades it has
// seen since it connected: a second of a day, sent with `partial: true`. Laid
// over the real candle the chart already fetched, it flattened today's bar to
// a line until the seeded one arrived a moment later, which is the newest
// candle blinking out and back when a market is opened that nobody had open.
describe('a partial candle over one the chart already has', () => {
  const DAY = 86400000
  const T = Date.UTC(2026, 10, 20)
  const today = { t: T, o: 0.95987, h: 0.97252, l: 0.88382, c: 0.90989, v: 84779512, q: 7.7e7, n: 1 }
  const history = () => fromHistory([
    { t: T - DAY, o: 1, h: 1.1, l: 0.9, c: 0.96, v: 9e7, q: 8.6e7, n: 1 },
    today,
  ], DAY, 'XRPUSDC')

  it('keeps the candle whole and moves only its close', () => {
    const s = applyBar(history(), {
      t: T, o: 0.90989, h: 0.90989, l: 0.90989, c: 0.9101, v: 523, q: 476, n: 1, partial: true,
    }, false)
    const i = s.n - 1
    expect(s.open[i]).toBe(today.o)
    expect(s.high[i]).toBe(today.h)
    expect(s.low[i]).toBe(today.l)
    expect(s.close[i]).toBe(0.9101)
    expect(s.volume[i]).toBe(today.v)
    expect(s.formingIndex).toBe(i)
  })

  it('still widens the candle when the partial one reaches past it', () => {
    const s = applyBar(history(), {
      t: T, o: 0.9, h: 0.99, l: 0.87, c: 0.98, v: 523, q: 476, n: 1, partial: true,
    }, false)
    const i = s.n - 1
    expect(s.high[i]).toBe(0.99)
    expect(s.low[i]).toBe(0.87)
    expect(s.close[i]).toBe(0.98)
  })

  it('takes a whole candle as it comes, smaller or not', () => {
    // The seeded candle is the truth, and the venue may revise one down.
    const s = applyBar(history(), { ...today, h: 0.97, v: 84000000, partial: false }, false)
    const i = s.n - 1
    expect(s.high[i]).toBe(0.97)
    expect(s.volume[i]).toBe(84000000)
  })

  it('draws a partial candle as it is where there was none', () => {
    const s = applyBar(history(), {
      t: T + DAY, o: 0.91, h: 0.91, l: 0.91, c: 0.91, v: 5, q: 4.55, n: 1, partial: true,
    }, false)
    const i = s.n - 1
    expect(s.open[i]).toBe(0.91)
    expect(s.volume[i]).toBe(5)
  })
})

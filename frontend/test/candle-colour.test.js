import { describe, expect, it } from 'vitest'
import { candleUp } from '../src/features/chart/lib/theme'

// A candle is coloured by its own open, the way TradingView draws one by
// default. It was coloured by the previous close, which drew a candle green
// with the price under its open: the body then ran from the price up to the
// open, and its bottom edge, the live price, moved on every tick of what read
// as a green candle whose bottom should be its open.

const bars = (rows) => ({
  open: Float64Array.from(rows.map((r) => r[0])),
  close: Float64Array.from(rows.map((r) => r[1])),
  n: rows.length,
})

describe('the colour of a candle', () => {
  it('is red below its own open, even above the previous close', () => {
    // Previous close 100, this one opened at 101 and trades at 100.5.
    expect(candleUp(bars([[99, 100], [101, 100.5]]), 1)).toBe(false)
  })

  it('is green above its own open, even below the previous close', () => {
    // A gap down that rallies: opened 95 under a close of 100, trades at 97.
    expect(candleUp(bars([[99, 100], [95, 97]]), 1)).toBe(true)
  })

  it('is green on its open', () => {
    expect(candleUp(bars([[99, 100], [100, 100]]), 1)).toBe(true)
  })

  it('reads the first bar the same way', () => {
    expect(candleUp(bars([[100, 99]]), 0)).toBe(false)
    expect(candleUp(bars([[99, 100]]), 0)).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { relativeVolume } from '../src/features/chart/lib/indicators.js'
import { computeIndicators } from '../src/features/chart/engine/computeIndicators.js'
import { CATALOGUE, DEFAULT_INDICATORS, activeIndicators } from '../src/features/chart/lib/catalogue.js'

// Relative volume: each bar's volume over the average of the bars before it.

describe('relative volume', () => {
  it('is each bar over the average of the period before it', () => {
    const v = Float64Array.from([10, 10, 10, 10, 40, 10])
    const r = relativeVolume(v, v.length, 4)
    expect(r.slice(0, 4).every((x) => Number.isNaN(x))).toBe(true)
    // 40 against four bars of 10, not against a window that holds the 40.
    expect(r[4]).toBe(4)
    // The spike is now in the window: (10+10+10+40)/4 = 17.5.
    expect(r[5]).toBeCloseTo(10 / 17.5, 10)
  })

  it('has no reading where nothing traded before it', () => {
    const v = Float64Array.from([0, 0, 0, 5])
    expect(Number.isNaN(relativeVolume(v, 4, 3)[3])).toBe(true)
  })

  it('is offered in the list and drawn as bars in the candles colours with 1x and 2x ruled', () => {
    expect(CATALOGUE.find((c) => c.key === 'rvol')?.name).toBe('Relative Volume')
    const n = 30
    const bars = {
      open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n),
      close: new Float64Array(n), volume: new Float64Array(n).fill(5), n, t0: 0, step: 60000, times: null,
    }
    for (let i = 0; i < n; i++) { bars.open[i] = 100; bars.close[i] = i % 2 ? 101 : 99; bars.high[i] = 102; bars.low[i] = 98 }
    bars.volume[n - 1] = 15
    const out = computeIndicators(bars, { rvol: { ...DEFAULT_INDICATORS.rvol, on: true } })
    const spec = out.oscs.find((o) => o.key === 'rvol')
    expect(spec.label).toBe('RVOL 20')
    expect(spec.hist[n - 1]).toBe(3)
    expect(spec.histSide[1]).toBe(true)
    expect(spec.histSide[2]).toBe(false)
    expect(spec.guides).toEqual([1, 2])
    // Fixed, so one spike cannot press the two rules together.
    expect(spec.fixed).toEqual([0, 5])
    expect(spec.format(3)).toBe('3.00x')
    // No swatch: the bars take the candles' colours, as volume's do.
    expect(activeIndicators({ rvol: { ...DEFAULT_INDICATORS.rvol, on: true } })).toEqual([])
  })
})

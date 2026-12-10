/**
 * The anchored VWAP drawing, which is the one drawing computed from the bars.
 *
 * The drawing module never sees the bars: the chart hands it `avwap(t)`, the
 * line on screen for an anchor time. What is tested here is that the drawing
 * asks for its own anchor, draws and hits exactly that path, and says nothing
 * when the chart answers that there is no line to draw.
 */
import { describe, expect, it } from 'vitest'
import { bandStyle, anyBand } from '../src/features/chart/lib/vwap.js'
import { mergeIndicators } from '../src/features/chart/lib/paneprefs.js'
import { TOOLS, hit, toolPoints, newDrawing, crossAt, LEG_IN } from '../src/features/chart/lib/drawings.js'
import { anchoredVwap, anchoredVwapBands } from '../src/features/chart/lib/indicators.js'

const plot = { x: 0, y: 0, w: 400, h: 200 }
const path = [
  { x: 100, y: 100, v: 50 },
  { x: 150, y: 80, v: 51 },
  { x: 200, y: 90, v: 50.5, live: true },
]
const asked = []
const map = {
  plot,
  x: (t) => t,
  y: (p) => 200 - p,
  avwap: (t, keep = true) => { asked.push([t, keep]); return t === 100 ? path : null },
}

describe('the anchored VWAP tool', () => {
  it('is on the rail as a one-click tool', () => {
    expect(TOOLS.find((t) => t.id === 'avwap')).toBeTruthy()
    expect(toolPoints('avwap')).toBe(1)
  })

  it('is hit on its line, and asks for its own anchor to find it', () => {
    const d = newDrawing('avwap', { t: 100, p: 0 })
    expect(hit(d, 125, 90, map)).toBe(true)
    expect(asked.map(([t]) => t)).toContain(100)
  })

  it('is not hit off its line', () => {
    const d = newDrawing('avwap', { t: 100, p: 0 })
    expect(hit(d, 125, 150, map)).toBe(false)
  })

  it('is never hit when the chart has no line for it', () => {
    const d = newDrawing('avwap', { t: 5, p: 0 })
    expect(hit(d, 5, 195, map)).toBe(false)
  })

  it('puts its cross at the right edge, level with the newest value', () => {
    const d = newDrawing('avwap', { t: 100, p: 0 })
    expect(crossAt(d, map, plot)).toEqual({ x: plot.w - LEG_IN, y: 90 })
  })

  it('asks the chart not to keep the path of one still being aimed', () => {
    asked.length = 0
    const d = { ...newDrawing('avwap', { t: 100, p: 0 }), aimed: true }
    hit(d, 125, 90, map)
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every(([, keep]) => keep === false)).toBe(true)
  })
})

describe('the sums behind it', () => {
  // Turnover over volume from the anchor, and nothing from before it.
  const series = {
    n: 4,
    volume: Float64Array.from([10, 2, 3, 0]),
    turnover: Float64Array.from([1000, 202, 309, 0]),
  }

  it('starts at the anchor bar, not before it', () => {
    const got = anchoredVwap(series, 1)
    expect(Number.isNaN(got[0])).toBe(true)
    expect(got[1]).toBeCloseTo(101, 12)
    expect(got[2]).toBeCloseTo((202 + 309) / 5, 12)
  })

  it('holds its value through a bar with no trades', () => {
    const got = anchoredVwap(series, 1)
    expect(got[3]).toBe(got[2])
  })
})

describe('the bands around it', () => {
  // Six bars, enough to get past the five with no bands.
  const series = {
    n: 7,
    volume: Float64Array.from([4, 10, 2, 3, 0, 5, 1]),
    turnover: Float64Array.from([400, 1000, 204, 297, 0, 510, 99]),
    high: Float64Array.from([101, 101, 103, 100, 100, 103, 100]),
    low: Float64Array.from([99, 99, 101, 98, 98, 101, 98]),
    close: Float64Array.from([100, 100, 102, 99, 99, 102, 99]),
  }

  // Written from the definition, not from the source: each bar's own VWAP is one
  // observation weighted by its volume, over the bars from the anchor.
  const naive = (from, i) => {
    let vol = 0
    let turn = 0
    for (let k = from; k <= i; k++) { vol += series.volume[k]; turn += series.turnover[k] }
    const mean = turn / vol
    let dev = 0
    for (let k = from; k <= i; k++) {
      if (!series.volume[k]) continue
      dev += series.volume[k] * (series.turnover[k] / series.volume[k] - mean) ** 2
    }
    return { mean, sigma: Math.sqrt(dev / vol) }
  }

  it('carries the same line as the plain anchored VWAP', () => {
    const got = anchoredVwapBands(series, 1)
    const plain = anchoredVwap(series, 1)
    for (let i = 0; i < series.n; i++) {
      if (Number.isNaN(plain[i])) expect(Number.isNaN(got.vwap[i])).toBe(true)
      else expect(got.vwap[i]).toBeCloseTo(plain[i], 12)
    }
  })

  it('has no bands until five bars from the anchor', () => {
    const got = anchoredVwapBands(series, 1)
    for (let i = 1; i < 5; i++) expect(Number.isNaN(got.upper[0][i])).toBe(true)
    expect(isFinite(got.upper[0][5])).toBe(true)
  })

  it('puts each band its multiple of the volume weighted deviation away', () => {
    const got = anchoredVwapBands(series, 1)
    for (const i of [5, 6]) {
      const { mean, sigma } = naive(1, i)
      expect(sigma).toBeGreaterThan(0)
      got.mults.forEach((k, b) => {
        expect(got.upper[b][i]).toBeCloseTo(mean + k * sigma, 9)
        expect(got.lower[b][i]).toBeCloseTo(mean - k * sigma, 9)
      })
    }
  })
})

describe('which bands a VWAP draws, and in what', () => {
  it('draws every band in the fallback when nothing was saved', () => {
    expect(bandStyle(undefined, 1, '#111111')).toEqual({ on: true, colour: '#111111', width: 0.6 })
    expect(bandStyle({}, 2, '#222222')).toEqual({ on: true, colour: '#222222', width: 0.6 })
  })

  it('reads the gear: a band switched off, a colour picked', () => {
    const v = { bandsShown: [true, false, true], bandColours: ['#aaaaaa', '#bbbbbb', '#cccccc'] }
    expect(bandStyle(v, 1, '#000000')).toEqual({ on: false, colour: '#bbbbbb', width: 0.6 })
    expect(bandStyle(v, 2, '#000000')).toEqual({ on: true, colour: '#cccccc', width: 0.6 })
  })
})

describe('the old single switch for the bands', () => {
  it('opens a chart saved with the bands off with every box off', () => {
    const v = mergeIndicators({ vwap: { on: true, bands: false } }).vwap
    expect('bands' in v).toBe(false)
    expect(v.bandsShown).toEqual([false, false, false])
    expect(anyBand(v)).toBe(false)
  })

  it('opens one saved with the bands on with every box on', () => {
    const v = mergeIndicators({ vwap: { on: true, bands: true } }).vwap
    expect('bands' in v).toBe(false)
    expect(anyBand(v)).toBe(true)
  })

  it('keeps the boxes a chart was saved with while the switch was on', () => {
    const v = mergeIndicators({ vwap: { bands: true, bandsShown: [true, false, false] } }).vwap
    expect(v.bandsShown).toEqual([true, false, false])
  })

  it('lets the switch off win over boxes saved beside it', () => {
    const v = mergeIndicators({ vwap: { bands: false, bandsShown: [true, true, true] } }).vwap
    expect(anyBand(v)).toBe(false)
  })
})

// Its bands are drawn as part of it, so a click on one takes hold of it. Only
// the ones switched on: a band that is not drawn is not there to be hit.
describe('the anchored VWAP\'s bands', () => {
  // One band, twenty pixels either side of the line.
  const banded = [
    { x: 100, y: 100, v: 50, bands: [{ up: 80, lo: 120 }] },
    { x: 200, y: 100, v: 50, bands: [{ up: 80, lo: 120 }], live: true },
  ]
  const at = (style) => ({ plot, x: (t) => t, y: (p) => 200 - p, avwap: () => banded, avwapStyle: style })
  const d = newDrawing('avwap', { t: 100, p: 0 })

  it('take hold of it, above the line and below it', () => {
    expect(hit(d, 150, 80, at(undefined))).toBe(true)
    expect(hit(d, 150, 120, at(undefined))).toBe(true)
    expect(hit(d, 150, 140, at(undefined))).toBe(false)
  })

  it('do not when they are switched off', () => {
    expect(hit(d, 150, 80, at({ bandsShown: [false] }))).toBe(false)
  })
})

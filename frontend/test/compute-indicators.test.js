/**
 * Every indicator on the chart, computed once for the whole series.
 *
 * This was the largest useMemo in Chart.jsx and could not be reached without
 * rendering a canvas. What it decides is what gets drawn, and the failures are
 * all silent: an oscillator with a pane and no spec draws an empty box, a spec
 * whose key no pane knows is computed every frame and never seen, and an
 * indicator turned off that still returns a line paints over the price.
 *
 * The arithmetic itself is not tested here, test/indicators.check.mjs already
 * computes every one of them a second time from its definition. This is about
 * what is asked for, what comes back, and the pairing between the two.
 */
import { describe, it, expect } from 'vitest'
import { computeIndicators, OSCILLATORS } from '../src/features/chart/engine/computeIndicators.js'
import { DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'

// A series long enough for every window in the set to have filled.
function series(n = 300) {
  const open = new Float64Array(n)
  const high = new Float64Array(n)
  const low = new Float64Array(n)
  const close = new Float64Array(n)
  const volume = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const p = 60000 + Math.sin(i / 7) * 400 + i * 3
    open[i] = p
    close[i] = p + (i % 3 === 0 ? -25 : 25)
    high[i] = Math.max(open[i], close[i]) + 30
    low[i] = Math.min(open[i], close[i]) - 30
    volume[i] = 100 + (i % 11) * 9
  }
  // Opening on a UTC midnight, so a session indicator has a whole session.
  return { open, high, low, close, volume, n, t0: Date.UTC(2026, 0, 1), step: 60000, times: null }
}

// Every setting on, so nothing is skipped for being off.
function allOn() {
  const out = {}
  for (const [k, v] of Object.entries(DEFAULT_INDICATORS)) out[k] = { ...v, on: true }
  return out
}

const EMPTY = { mas: [], bb: null, don: null, kc: null, st: null, ichi: null, vol: null, oscs: [] }

describe('what is asked for', () => {
  it('computes nothing when nothing is on', () => {
    const off = {}
    for (const [k, v] of Object.entries(DEFAULT_INDICATORS)) off[k] = { ...v, on: false }
    expect(computeIndicators(series(), off)).toEqual(EMPTY)
  })

  // Both happen on a cold load: the settings come out of localStorage before
  // the first bar arrives, and a pane can be opened on a symbol still loading.
  it('computes nothing without bars, or without settings', () => {
    expect(computeIndicators({ n: 0 }, allOn())).toEqual(EMPTY)
    expect(computeIndicators(series(), null)).toEqual(EMPTY)
    expect(computeIndicators(series(), undefined)).toEqual(EMPTY)
  })
})

// Settlements every eight hours from the series' first bar, for the funding pane.
const FUNDING = [0, 1, 2].map((k) => ({ t: Date.UTC(2026, 0, 1) + k * 8 * 3600000, r: 0.0001 * (k - 1) }))

describe('the panes and their contents', () => {
  const ind = computeIndicators(series(), allOn(), { funding: FUNDING })

  // The invariant that makes the panes work. Chart.jsx sizes one pane per
  // OSCILLATORS key that is on and then looks the spec up by key: an indicator
  // in that list with nothing to draw is an empty box on screen, and one this
  // function computes that the list does not know is work done every frame for
  // a pane that does not exist. Adding an indicator to one list and not the
  // other is exactly the mistake this catches.
  it('gives every oscillator that has a pane something to draw', () => {
    expect([...ind.oscs.map((o) => o.key)].sort()).toEqual([...OSCILLATORS].sort())
  })

  it('carries a label and a colour on every one, which is what the legend reads', () => {
    for (const o of ind.oscs) {
      expect(o.label, o.key).toBeTruthy()
      expect(o.colour, o.key).toBeTruthy()
    }
  })

  it('gives every one something with a value in it', () => {
    for (const o of ind.oscs) {
      const drawn = [...(o.lines || []), ...(o.hist ? [o.hist] : [])]
      expect(drawn.length, o.key).toBeGreaterThan(0)
      const values = drawn.flatMap((l) => Array.from(l).filter((v) => Number.isFinite(v)))
      expect(values.length, o.key).toBeGreaterThan(0)
    }
  })

  // A stochastic is read against 80 and 20 on a fixed 0-to-100 rule and must
  // never be auto-fitted; a MACD has no natural range and must always be.
  // Getting this backwards draws an RSI that never touches its own guides.
  it('pins the bounded ones to their own scale and leaves the rest to fit', () => {
    const at = (k) => ind.oscs.find((o) => o.key === k)
    for (const k of ['rsi', 'stoch', 'srsi', 'mfi', 'uo', 'aroon']) {
      expect(at(k).fixed, k).toEqual([0, 100])
    }
    expect(at('willr').fixed).toEqual([-100, 0])
    expect(at('cmo').fixed).toEqual([-100, 100])
    for (const k of ['macd', 'atr', 'obv', 'ad']) {
      expect(at(k).fixed, k).toBeUndefined()
    }
  })

  // Volume is a quantity, not a deviation. A fitted floor would draw the
  // quietest bar on screen as nothing at all.
})

// Volume is not one of the panes. It is drawn over the candles it belongs to,
// so turning it on does not take height off the chart, which means it must
// not appear in the pane list, or a pane would be sized for a spec that is not
// there.
describe('volume, which draws on the price', () => {
  it('takes no pane', () => {
    expect(OSCILLATORS).not.toContain('vol')
    expect(computeIndicators(series(), allOn()).oscs.map((o) => o.key))
      .not.toContain('vol')
  })

  it('comes back as its own reading when it is on', () => {
    const bars = series()
    const vol = computeIndicators(bars, allOn()).vol
    expect(vol.hist).toHaveLength(bars.n)
  })

  // One rule read twice: a volume bar and the candle above it can never
  // disagree about which way that bar went.
  it('colours each bar the way its candle was coloured', () => {
    const bars = series()
    const vol = computeIndicators(bars, allOn()).vol
    expect(vol.side).toHaveLength(bars.n)
    expect(vol.side.some((x) => x)).toBe(true)
    expect(vol.side.some((x) => !x)).toBe(true)
  })

  it('is absent when it is off', () => {
    expect(computeIndicators(series(), {}).vol).toBe(null)
  })
})

describe('the overlays on the price', () => {
  it('names each moving average by what it is, which is what the legend shows', () => {
    const ind = computeIndicators(series(), allOn())
    expect(ind.mas).toHaveLength(3)
    for (const ma of ind.mas) {
      expect(ma.label).toMatch(/^[A-Z]+ \d+$/)
      expect(ma.values.length).toBe(300)
    }
  })

  it('answers a band, a channel and a trend when they are asked for', () => {
    const ind = computeIndicators(series(), allOn())
    for (const k of ['bb', 'don', 'kc', 'st']) expect(ind[k], k).toBeTruthy()
  })

  // An overlay left computed while off is a line painted over the price.
  it('leaves out the ones that are off, one at a time', () => {
    for (const k of ['bb', 'don', 'kc', 'st']) {
      const ind = computeIndicators(series(), { ...allOn(), [k]: { ...DEFAULT_INDICATORS[k], on: false } })
      expect(ind[k], k).toBe(null)
    }
    for (const k of ['ma1', 'ma2', 'ma3']) {
      const ind = computeIndicators(series(), { ...allOn(), [k]: { ...DEFAULT_INDICATORS[k], on: false } })
      expect(ind.mas.map((m) => m.key), k).not.toContain(k)
    }
  })

  it('leaves an oscillator out one at a time as well', () => {
    for (const k of OSCILLATORS) {
      const ind = computeIndicators(series(), { ...allOn(), [k]: { ...DEFAULT_INDICATORS[k], on: false } })
      expect(ind.oscs.map((o) => o.key), k).not.toContain(k)
      expect(ind.oscs, k).toHaveLength(OSCILLATORS.length - 1)
    }
  })
})

import { describe, expect, it } from 'vitest'
import { paintVwap, paintIndicatorOverlays } from '../src/features/chart/engine/paint/overlays.js'
import { paintOpenPosition } from '../src/features/chart/engine/paint/position.js'
import { paintRestingOrders } from '../src/features/chart/engine/paint/resting.js'
import { paintClosedTrades } from '../src/features/chart/engine/paint/trades.js'

// Every flat stretch of a line on the chart lands on whole device pixels.
//
// The canvas is scaled by devicePixelRatio, 1.25 on a laptop at 125%. A line
// drawn where its price fell straddles two rows of pixels at a fraction that
// changes with the price, so as the chart is dragged the VWAP's bands, the
// entry and every other level go faint and heavy and faint again: one width,
// one colour, read as several. The drawing tools were fixed for this with
// crisp(); these are the rest of the chart's lines.

const DPRS = [1.25, 1.5, 2]
const PRICES = [100.13, 100.4, 131.897, 212.653, 287.31]

function recorder(dpr) {
  const strokes = []
  let path = []
  const state = { lineWidth: 1 }
  const g = new Proxy(state, {
    get(t, k) {
      if (k === 'getTransform') return () => ({ a: dpr, d: dpr })
      if (k === 'beginPath') return () => { path = [] }
      if (k === 'moveTo' || k === 'lineTo') return (x, y) => { path.push([x, y]) }
      if (k === 'stroke') return () => { strokes.push({ path, width: t.lineWidth }) }
      if (k === 'measureText') return (s) => ({ width: String(s).length * 6 })
      if (k in t) return t[k]
      return () => {}
    },
    set(t, k, v) { t[k] = v; return true },
  })
  return { g, strokes }
}

const whole = (v) => Math.abs(v - Math.round(v)) < 1e-6

// The flat runs of every stroke: two points in a row at one height.
function flats(strokes) {
  const out = []
  for (const s of strokes) {
    for (let i = 1; i < s.path.length; i++) {
      if (s.path[i][1] === s.path[i - 1][1] && s.path[i][0] !== s.path[i - 1][0]) out.push({ y: s.path[i][1], width: s.width })
    }
  }
  return out
}

function expectCrisp(paintAt, what) {
  for (const dpr of DPRS) {
    let seen = 0
    for (const price of PRICES) {
      const { g, strokes } = recorder(dpr)
      paintAt(g, price)
      for (const f of flats(strokes)) {
        seen++
        const lo = (f.y - f.width / 2) * dpr
        const hi = (f.y + f.width / 2) * dpr
        expect(whole(lo) && whole(hi), `${what} dpr ${dpr} at ${price}: ${lo}..${hi}`).toBe(true)
      }
    }
    expect(seen, `${what} drew no flat line at dpr ${dpr}`).toBeGreaterThan(0)
  }
}

const plot = { x: 0, y: 0, w: 700, h: 400 }
const toY = (p) => 400 - p
const flatBars = (n) => ({ n, t0: 0, step: 60_000, close: Array(n).fill(100) })

describe('the chart draws its lines on whole device pixels', () => {
  it('the session VWAP and its bands', () => {
    expectCrisp((g, price) => {
      const n = 6
      const at = (d) => Array(n).fill(price + d)
      paintVwap(g, {
        bars: flatBars(n), bw: 10, firstVisible: 0, lastVisible: n - 1, toX: (i) => i * 10.37, toY,
        vwap: { from: 0, vwap: at(0), mults: [1, 2], upper: [at(7.3), at(14.6)], lower: [at(-7.3), at(-14.6)] },
        vwapBands: true, indicators: { vwap: { width: 1.5 } },
      })
    }, 'vwap')
  })

  it('an indicator overlay', () => {
    expectCrisp((g, price) => {
      const n = 6
      const at = (d) => Array(n).fill(price + d)
      paintIndicatorOverlays(g, {
        bars: flatBars(n), plot, bw: 10, firstVisible: 0, lastVisible: n - 1, toX: (i) => i * 10.37, toY,
        ind: { mas: [], bb: { up: at(5.1), lo: at(-5.1), mid: at(0) } }, indicators: { bb: { width: 1 } },
      })
    }, 'bollinger')
  })

  it("the position's entry, target and stop", () => {
    expectCrisp((g, price) => {
      paintOpenPosition(g, {
        plot, toY, priceW: 60, dp: 2, quoteAsset: 'USDC', positionQty: 1, hits: {},
        position: { side: 'long', entry: price, tp: price + 33.7, sl: price - 21.3, qty: 1, pending: false, tpSet: true, slSet: true },
      })
    }, 'position')
  })

  it('a resting order under the pointer', () => {
    expectCrisp((g, price) => {
      paintRestingOrders(g, {
        plot, toY, dp: 2, highlightID: '1', legendRef: { current: null },
        resting: [{ venue_order_id: '1', side: 'buy', price, qty: 1 }],
      })
    }, 'resting')
  })

  it('a closed trade', () => {
    expectCrisp((g, price) => {
      paintClosedTrades(g, {
        bars: flatBars(20), plot, bw: 10, firstVisible: 0, lastVisible: 19, toX: (i) => i * 10, toY,
        trades: [{ openedAt: 60_000, closedAt: 600_000, entry: price, tp: price + 20.3, sl: price - 9.7, exit: price + 3, r: 1 }],
      })
    }, 'trade')
  })
})

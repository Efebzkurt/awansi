import { describe, expect, it, vi } from 'vitest'

// The dates under the chart sit on a ground of their own.
//
// They were painted first and had none, so everything painted after them that
// reaches the bottom of the canvas, volume, VWAP, a drawing, the oscillator
// pane, ran straight through the strip and behind the text.

const order = []
const record = (name) => () => { order.push(name) }
vi.mock('../src/features/chart/engine/paint/labels.js', async (real) => ({
  ...(await real()),
  paintPriceLabels: record('price labels'),
  paintTimeLabels: record('time labels'),
}))
vi.mock('../src/features/chart/engine/paint/volume.js', () => ({
  paintVolume: record('volume'), paintVolumeReadout: record('volume readout'),
}))
vi.mock('../src/features/chart/engine/paint/overlays.js', () => ({
  paintVwap: record('vwap'), paintIndicatorOverlays: record('overlays'),
}))
vi.mock('../src/features/chart/engine/paint/candles.js', () => ({
  paintSeams: record('seams'), paintCandles: record('candles'),
}))
vi.mock('../src/features/chart/engine/paint/drawings.js', () => ({ paintDrawings: record('drawings') }))
vi.mock('../src/features/chart/engine/paint/livePrice.js', () => ({ paintLivePrice: record('live price') }))
vi.mock('../src/features/chart/engine/paint/trades.js', () => ({ paintClosedTrades: record('trades') }))
vi.mock('../src/features/chart/engine/paint/position.js', () => ({ paintOpenPosition: record('position') }))
vi.mock('../src/features/chart/engine/paint/resting.js', () => ({ paintRestingOrders: record('resting') }))
vi.mock('../src/features/chart/engine/paint/oscillators.js', () => ({ paintOscillatorPanes: record('oscillators') }))
vi.mock('../src/features/chart/engine/paint/crosshair.js', () => ({ paintCrosshair: record('crosshair') }))
vi.mock('../src/features/chart/engine/paint/levelStrip.js', () => ({ paintLevelStrip: record('level strip') }))
vi.mock('../src/features/chart/engine/paint/axes.js', () => ({ paintAxisSeparators: record('separators') }))

const { paintChart } = await import('../src/features/chart/engine/paint.js')
const labels = await vi.importActual('../src/features/chart/engine/paint/labels.js')
const { T } = await import('../src/features/chart/lib/theme')
const { TIME_H } = await import('../src/features/chart/engine/layout.js')

describe('the dates under the chart', () => {
  it('are painted after everything that can reach the strip they sit in', () => {
    order.length = 0
    paintChart({}, {})
    const at = order.indexOf('time labels')
    for (const under of ['volume', 'vwap', 'overlays', 'candles', 'drawings', 'oscillators']) {
      expect(order.indexOf(under), `${under} is painted over the dates`).toBeLessThan(at)
    }
    // The crosshair's own date tag still sits over them.
    expect(order.indexOf('crosshair')).toBeGreaterThan(at)
  })

  it('sit on the chart ground, filled across the strip before the text', () => {
    const ops = []
    const g = {
      set fillStyle(v) { ops.push(['style', v]) },
      set textAlign(_) {},
      fillRect: (x, y, w, h) => ops.push(['rect', x, y, w, h]),
      fillText: () => ops.push(['text']),
    }
    const size = { w: 800, h: 400 }
    labels.paintTimeLabels(g, {
      bars: { n: 0 }, view: { count: 0 }, size, plot: { x: 0, w: 700 },
      bw: 1, firstVisible: 0, lastVisible: 0, toX: (i) => i,
    })
    const fill = ops.findIndex((o) => o[0] === 'rect')
    expect(ops[fill]).toEqual(['rect', 0, size.h - TIME_H, size.w, TIME_H])
    expect(ops[fill - 1]).toEqual(['style', T.bg])
  })
})

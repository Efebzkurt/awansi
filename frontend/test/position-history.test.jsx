import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('../src/shared/api/history.js', async (orig) => ({
  ...(await orig()),
  fetchHistory: vi.fn(),
  fetchPositionChart: vi.fn(() => new Promise(() => {})),
}))

import Blotter from '../src/features/account/Blotter.jsx'
import { fetchHistory, fetchPositionChart, historyPath, positionChartPath } from '../src/shared/api/history.js'
import { ARROW, AXIS_H, TAG_H, layout, placeTags, priceTicks, tickPlaces } from '../src/features/account/blotter/positionChart.js'
import { lasting } from '../src/features/account/blotter/PositionHistory.jsx'
import { demoFetch } from '../src/shared/api/demo.js'

/**
 * The position history tab: a row for every position taken back to flat.
 *
 * What counts as one position is the daemon's rule and is tested there, in
 * internal/account/positions_test.go. These are the tab: that it asks for the
 * positions, and that every figure the daemon sends is on the row or under it.
 */

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const CLOSED = {
  venue: 'hyperliquid', id: '91', symbol: 'DOGEUSDC', side: 'long',
  opened_ms: new Date(2026, 9, 3, 9, 0, 0).getTime(),
  closed_ms: new Date(2026, 9, 3, 11, 30, 0).getTime(),
  entry_price: '0.25', close_price: '0.4', closed_qty: '100', max_qty: '100',
  closing_pnl: '15', fees: '0.04', funding: '-0.01', realized_pnl: '14.95', fills: 3,
}

describe('the position history tab', () => {
  it('asks the positions route', () => {
    expect(historyPath('positions', { venue: 'all', from: 1, to: 2 })).toBe('/api/history/positions?venue=all&from=1&to=2')
  })

  it('draws each closed position as a row of market, direction and what it made', async () => {
    fetchHistory.mockReset()
    fetchHistory.mockResolvedValue({ rows: [CLOSED], notices: [], covered: { from_ms: 0, to_ms: Date.now() }, symbols: ['DOGEUSDC'] })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Position History' })) })
    expect(fetchHistory.mock.calls.at(-1)[0]).toBe('positions')
    const row = screen.getByRole('button', { name: /DOGEUSDC/ })
    expect(row.textContent).toContain('Long')
    expect(row.textContent).toContain('+14.95')
    // Shut to begin with: the rest of the position is not on the page.
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Entry Price')).toBeNull()
  })

  // The selected exchange's closed positions alone. It asked for every
  // exchange's, as the order and trade tabs do, so a Propr desk listed the
  // Hyperliquid account's positions beside its own.
  it("lists the selected exchange's positions only, and follows a switch", async () => {
    fetchHistory.mockReset()
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: { from_ms: 0, to_ms: Date.now() }, symbols: [] })
    const view = render(<Blotter orders={{}} positions={[]} venue="propr" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Position History' })) })
    const asked = () => fetchHistory.mock.calls.filter((c) => c[0] === 'positions').map((c) => c[1].venue)
    expect(asked().at(-1)).toBe('propr')
    await act(async () => { view.rerender(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />) })
    expect(asked().at(-1)).toBe('hyperliquid')
    expect(asked()).not.toContain('all')
  })

  it('opens the rest of the position under its row, and shuts it again', async () => {
    fetchHistory.mockReset()
    fetchHistory.mockResolvedValue({ rows: [CLOSED], notices: [], covered: { from_ms: 0, to_ms: Date.now() }, symbols: ['DOGEUSDC'] })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Position History' })) })
    const row = screen.getByRole('button', { name: /DOGEUSDC/ })
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    const more = document.getElementById(row.getAttribute('aria-controls'))
    expect(more).toBeTruthy()
    for (const [label, value] of [
      ['Lasting', '2h 30m'], ['Closed Vol.', '100'], ['Entry Price', '0.25'], ['Avg. Close Price', '0.4'],
      ['Max Size', '100'], ['Closed PnL', '+15'], ['Fees', '0.04'], ['Funding', '-0.01'],
    ]) {
      const fig = within(more).getByText(label).closest('div')
      expect(fig.querySelector('dd').textContent).toContain(value)
    }
    expect(within(more).getByText('Opened')).toBeTruthy()
    expect(within(more).getByText('Closed')).toBeTruthy()
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(row.getAttribute('aria-controls'))).toBeNull()
  })

  it('says so when no position was closed in the range', async () => {
    fetchHistory.mockReset()
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: { from_ms: 0, to_ms: Date.now() }, symbols: [] })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Position History' })) })
    expect(screen.getByText('No positions were closed in this range.')).toBeTruthy()
  })
})

// The chart the daemon sends for CLOSED: fifteen-minute candles from an hour
// before it opened to an hour after it closed, and its three fills.
const STEP = 15 * 60e3
const CHART = {
  symbol: 'DOGEUSDC', side: 'long', interval: '15m', step_ms: STEP,
  from_ms: CLOSED.opened_ms - 4 * STEP, to_ms: CLOSED.closed_ms + 4 * STEP,
  opened_ms: CLOSED.opened_ms, closed_ms: CLOSED.closed_ms,
  entry_price: '0.25', close_price: '0.4',
  bars: Array.from({ length: 19 }, (_, i) => ({
    t: CLOSED.opened_ms - 4 * STEP + i * STEP, o: 0.2 + i * 0.01, h: 0.22 + i * 0.01, l: 0.19 + i * 0.01, c: 0.21 + i * 0.01,
  })),
  fills: [
    { at_ms: CLOSED.opened_ms, side: 'buy', price: '0.2', qty: '50' },
    { at_ms: CLOSED.opened_ms + 3600e3, side: 'buy', price: '0.3', qty: '50' },
    { at_ms: CLOSED.closed_ms, side: 'sell', price: '0.4', qty: '100' },
  ],
  kept: true,
}

async function openedRow(chart, id) {
  fetchHistory.mockReset()
  fetchHistory.mockResolvedValue({ rows: [{ ...CLOSED, id }], notices: [], covered: { from_ms: 0, to_ms: Date.now() }, symbols: ['DOGEUSDC'] })
  fetchPositionChart.mockReset()
  if (chart instanceof Error) fetchPositionChart.mockRejectedValue(chart)
  else fetchPositionChart.mockResolvedValue(chart)
  render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Position History' })) })
  const row = screen.getByRole('button', { name: /DOGEUSDC/ })
  // Nothing is asked for a row nobody opened.
  expect(fetchPositionChart).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(row) })
  return row
}

describe('the chart under a closed position', () => {
  it('asks the chart route for the row it is under', () => {
    expect(positionChartPath({ venue: 'hyperliquid', symbol: 'DOGEUSDC', id: '91' }))
      .toBe('/api/history/positions/chart?venue=hyperliquid&symbol=DOGEUSDC&id=91')
  })

  it('opens under the figures when the row is pressed, with every candle and fill on it, and is asked for once', async () => {
    const row = await openedRow(CHART, '91')
    expect(fetchPositionChart).toHaveBeenCalledWith({ venue: 'hyperliquid', symbol: 'DOGEUSDC', id: '91' })
    const more = document.getElementById(row.getAttribute('aria-controls'))
    const chart = within(more).getByRole('img', { name: 'DOGEUSDC long on 15m candles, 2 buys and 1 sell' })
    // Below the figures, not beside or above them.
    const figures = more.querySelector('dl')
    expect(figures.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(chart.querySelectorAll('.pos-chart-up, .pos-chart-down')).toHaveLength(19)
    // Each fill a tag with its side written in it.
    const buys = [...chart.querySelectorAll('.pos-chart-fill.buy')]
    const sells = [...chart.querySelectorAll('.pos-chart-fill.sell')]
    expect(buys).toHaveLength(2)
    expect(sells).toHaveLength(1)
    for (const m of buys) expect(m.querySelector('text').textContent).toBe('BUY')
    expect(sells[0].querySelector('text').textContent).toBe('SELL')
    // Candles and arrows, nothing else to decode: no shaded span, no lines
    // across, no key of symbols under it.
    expect(chart.querySelectorAll('.pos-chart-held, .pos-chart-level')).toHaveLength(0)
    expect(chart.querySelectorAll('.pos-chart-up rect, .pos-chart-down rect')).toHaveLength(19)
    expect(within(more).getByText('15m candles')).toBeTruthy()
    expect(within(more).queryByText('Entry')).toBeNull()

    // Shut and opened again: drawn from what this tab already has.
    fireEvent.click(row)
    await act(async () => { fireEvent.click(row) })
    expect(fetchPositionChart).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('img', { name: /DOGEUSDC long/ })).toBeTruthy()
  })

  // Seen on real positions: a fill's price is inside its candle, and a tag
  // hung off the price covered the candle it was about, and its neighbours.
  it('never draws a tag over a candle', async () => {
    // A buy in the middle of a tall candle with lower ones beside it, a sell
    // in the middle of one with higher ones beside it, and a second buy one
    // candle after the first.
    const t0 = CLOSED.opened_ms - 4 * STEP
    const bars = Array.from({ length: 19 }, (_, i) => ({
      t: t0 + i * STEP, o: 0.3, h: 0.34 + (i % 3) * 0.01, l: 0.26 - (i % 3) * 0.01, c: 0.31,
    }))
    const chart = {
      ...CHART, bars,
      fills: [
        { at_ms: t0 + 6 * STEP, side: 'buy', price: '0.3', qty: '50' },
        { at_ms: t0 + 7 * STEP, side: 'buy', price: '0.3', qty: '50' },
        { at_ms: t0 + 12 * STEP, side: 'sell', price: '0.3', qty: '100' },
      ],
    }
    await openedRow(chart, '94')
    const svg = screen.getByRole('img', { name: /DOGEUSDC long/ })
    const candles = [...svg.querySelectorAll('.pos-chart-up line, .pos-chart-down line')].map((l) => ({
      x: Number(l.getAttribute('x1')),
      y1: Math.min(Number(l.getAttribute('y1')), Number(l.getAttribute('y2'))),
      y2: Math.max(Number(l.getAttribute('y1')), Number(l.getAttribute('y2'))),
    }))
    const boxes = []
    for (const tag of svg.querySelectorAll('.pos-chart-fill')) {
      const r = tag.querySelector('rect')
      const box = {
        x1: Number(r.getAttribute('x')), y1: Number(r.getAttribute('y')),
        x2: Number(r.getAttribute('x')) + Number(r.getAttribute('width')),
        y2: Number(r.getAttribute('y')) + Number(r.getAttribute('height')),
      }
      // The point: from where it starts to the tag.
      const [, px, py] = tag.querySelector('path').getAttribute('d').match(/^M([\d.]+) ([\d.]+)/).map(Number)
      const point = { x1: px - 1, x2: px + 1, y1: Math.min(py, box.y1, box.y2), y2: Math.max(py, box.y1, box.y2) }
      for (const b of [box, point]) {
        for (const c of candles) {
          const across = c.x >= b.x1 && c.x <= b.x2
          const overlaps = c.y1 < b.y2 && b.y1 < c.y2
          expect(across && overlaps, `a tag at ${JSON.stringify(b)} covers the candle at ${JSON.stringify(c)}`).toBe(false)
        }
      }
      boxes.push(box)
    }
    // Nor one tag over another.
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        expect(a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2).toBe(false)
      }
    }
  })

  it('says why there are no candles when the exchange no longer keeps them', async () => {
    await openedRow({ ...CHART, interval: '', step_ms: 0, bars: [] }, '92')
    expect(screen.getByText('The exchange no longer keeps candles from this far back.')).toBeTruthy()
  })

  it('says a failure in the server\'s own words', async () => {
    await openedRow(new Error('The chart could not be loaded. Please try again.'), '93')
    expect(screen.getByText('The chart could not be loaded. Please try again.')).toBeTruthy()
  })
})

describe('where the chart puts things', () => {
  it('puts a fill on the middle of the candle it happened in', () => {
    const g = layout(CHART, 600, 260)
    const at = CHART.fills[1].at_ms
    const slot = Math.floor((at - CHART.from_ms) / STEP)
    expect(g.xOf(at)).toBeCloseTo((slot + 0.5) * g.slot)
    expect(g.xOf(at + 60e3)).toBe(g.xOf(at))
  })

  it('keeps every candle inside the box, and every arrow clear of the edge and the times', () => {
    // A sell at the very top and a buy at the very bottom: the arrows that
    // stand furthest off the prices.
    const edge = {
      ...CHART,
      fills: [
        { at_ms: CHART.from_ms, side: 'sell', price: String(Math.max(...CHART.bars.map((b) => b.h))), qty: '1' },
        { at_ms: CHART.from_ms, side: 'buy', price: String(Math.min(...CHART.bars.map((b) => b.l))), qty: '1' },
      ],
    }
    const g = layout(edge, 600, 260)
    for (const b of edge.bars) {
      expect(g.yOf(b.h)).toBeGreaterThanOrEqual(0)
      expect(g.yOf(b.l)).toBeLessThanOrEqual(260 - AXIS_H)
    }
    const [sell, buy] = placeTags(edge, g)
    expect(sell.top).toBeGreaterThanOrEqual(0)
    expect(buy.top + TAG_H).toBeLessThanOrEqual(260 - AXIS_H)
    expect(ARROW).toBeGreaterThan(TAG_H)
  })

  it('writes the scale in round steps, to the places the step needs', () => {
    expect(priceTicks(0.19, 0.42, 5)).toEqual({ ticks: [0.2, 0.25, 0.3, 0.35, 0.4], step: 0.05 })
    expect(priceTicks(2300, 2460, 4).step).toBe(50)
    expect(tickPlaces(0.05)).toBe(2)
    expect(tickPlaces(50)).toBe(0)
    expect(tickPlaces(0.001)).toBe(3)
  })
})

describe('how long a position lasted', () => {
  it('is the two largest units, or under a minute', () => {
    expect(lasting(20e3)).toBe('under a minute')
    expect(lasting(9 * 60e3)).toBe('9m')
    expect(lasting(90 * 60e3)).toBe('1h 30m')
    expect(lasting(2 * 3600e3)).toBe('2h')
    expect(lasting(26 * 3600e3 + 5 * 60e3)).toBe('1d 2h')
  })
})

describe('the demo account', () => {
  it('closes positions from its own trades, and leaves the open ones out', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      tickers: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'HYPEUSDC'].map((symbol) => ({ symbol, last: 100 })),
    })))
    const page = await (await demoFetch(`/api/history/positions?from=0&to=${Date.now()}`)).json()
    expect(page.rows.length).toBeGreaterThanOrEqual(3)
    for (const p of page.rows) {
      expect(p.closed_qty).toBe(p.max_qty)
      expect(p.closed_ms).toBeGreaterThan(p.opened_ms)
    }
    // Newest first.
    expect(page.rows.map((p) => p.closed_ms)).toEqual([...page.rows.map((p) => p.closed_ms)].sort((a, b) => b - a))
  })

  it('draws a chart for each closed position whose candles pass through its fills', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      tickers: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'HYPEUSDC'].map((symbol) => ({ symbol, last: 100 })),
    })))
    const page = await (await demoFetch(`/api/history/positions?from=0&to=${Date.now()}`)).json()
    for (const p of page.rows) {
      const r = await demoFetch(`/api/history/positions/chart?venue=hyperliquid&symbol=${p.symbol}&id=${p.id}`)
      expect(r.ok).toBe(true)
      const c = await r.json()
      expect(c.bars.length).toBeGreaterThan(10)
      expect(c.bars.length).toBeLessThanOrEqual(200)
      expect(c.fills.length).toBe(p.fills)
      for (const f of c.fills) {
        const bar = c.bars.find((b) => f.at_ms >= b.t && f.at_ms < b.t + c.step_ms)
        expect(bar).toBeTruthy()
        expect(Number(f.price)).toBeGreaterThanOrEqual(bar.l)
        expect(Number(f.price)).toBeLessThanOrEqual(bar.h)
      }
    }
    const missing = await demoFetch('/api/history/positions/chart?venue=hyperliquid&symbol=BTCUSDC&id=nope')
    expect(missing.status).toBe(404)
  })
})

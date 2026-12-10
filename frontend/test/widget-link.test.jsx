import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import PairSelect from '../src/shared/ui/PairSelect.jsx'
import { LINK_KEYS, chartPairs, measurePanes, readLinked } from '../src/features/chart/lib/chartPairs.js'

vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => Promise.resolve([
    { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
    { symbol: 'HYPEUSDC', base: 'HYPE', quote: 'USDC' },
    { symbol: 'SOLUSDC', base: 'SOL', quote: 'USDC' },
    { symbol: 'XYZ:GOLDUSDC', base: 'GOLD', quote: 'USDC', dex: 'xyz' },
  ]),
}))

afterEach(cleanup)

const rows = (c) => [...c.querySelectorAll('.sym-row .sr-sym')].map((n) => n.textContent)

// A widget put on the desk opened on the pair it last read: a gold tape beside
// a HYPE chart and a BTC chart. It opens on the biggest chart's now, and one
// linked to the charts offers only their pairs.
describe('the charts\' pairs', () => {
  it('lead with the biggest chart, then follow the panes\' order', () => {
    const panes = [{ symbol: 'BTCUSDC' }, { symbol: 'HYPEUSDC' }, { symbol: 'BTCUSDC' }]
    expect(chartPairs(panes)).toEqual(['BTCUSDC', 'HYPEUSDC'])
    expect(chartPairs(panes, { BTCUSDC: 200, HYPEUSDC: 500 })).toEqual(['HYPEUSDC', 'BTCUSDC'])
  })

  it('are measured off the panes as drawn', () => {
    const root = document.createElement('div')
    for (const [sym, w, h] of [['BTCUSDC', 400, 300], ['HYPEUSDC', 800, 600]]) {
      const el = document.createElement('section')
      el.className = 'pane'
      el.setAttribute('data-symbol', sym)
      el.getBoundingClientRect = () => ({ width: w, height: h })
      root.appendChild(el)
    }
    expect(chartPairs([{ symbol: 'BTCUSDC' }, { symbol: 'HYPEUSDC' }], measurePanes(root)))
      .toEqual(['HYPEUSDC', 'BTCUSDC'])
  })
})

describe('a widget\'s pair picker, linked to the charts', () => {
  const open = (c) => fireEvent.click(c.querySelector('.pair-select-btn'))

  it('offers every market until linked, and only the charts\' pairs once it is', async () => {
    const set = vi.fn()
    const link = { on: false, set, pairs: ['HYPEUSDC', 'BTCUSDC'] }
    const { container, rerender } = render(
      <PairSelect symbol="XYZ:GOLDUSDC" onPick={() => {}} venue="hyperliquid" link={link} />,
    )
    open(container)
    await waitFor(() => expect(rows(container)).toHaveLength(4))

    fireEvent.click(container.querySelector('.pair-link'))
    expect(set).toHaveBeenCalledWith(true)

    rerender(<PairSelect symbol="HYPEUSDC" onPick={() => {}} venue="hyperliquid" link={{ ...link, on: true }} />)
    await waitFor(() => expect(rows(container)).toEqual(['HYPEUSDC', 'BTCUSDC']))
    expect(container.querySelector('.pair-link').getAttribute('aria-checked')).toBe('true')
  })

  it('has no link where the widget offers none', () => {
    const { container } = render(<PairSelect symbol="BTCUSDC" onPick={() => {}} venue="hyperliquid" />)
    open(container)
    expect(container.querySelector('.pair-link')).toBe(null)
  })
})

// The link read off unless turned on, so on every refresh the book sat on BTC
// beside a tape on HYPE. Linked is the default now, and the "off" every desk
// wrote back under the first keys is not read.
describe('a widget\'s link to the charts, as stored', () => {
  afterEach(() => localStorage.clear())

  it('is on for a desk that never said', () => {
    expect(readLinked(null)).toBe(true)
    expect(readLinked('')).toBe(true)
  })

  it('stays off once turned off, and on once turned on', () => {
    expect(readLinked('0')).toBe(false)
    expect(readLinked('1')).toBe(true)
  })

  it('does not read the off the first keys wrote back', () => {
    localStorage.setItem('tb.book.link.v1', '0')
    localStorage.setItem('tb.trades.link.v1', '0')
    localStorage.setItem('tb.funding.link.v1', '0')
    for (const key of Object.values(LINK_KEYS)) expect(readLinked(localStorage.getItem(key))).toBe(true)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import TradesTape, { sizeRangeText } from '../src/features/market/TradesTape.jsx'
import {
  clockOf, flow, listed, mergeTape, notional, sizeText, withMax, withMin,
} from '../src/features/market/tape.js'

vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => Promise.resolve([
    { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
    { symbol: 'ETHUSDC', base: 'ETH', quote: 'USDC' },
  ]),
}))

const p = (seq, price, qty, side, at) => ({ seq, price, qty, side, at_ms: at })

describe('the tape list', () => {
  it('puts a frame newest first, over what it held', () => {
    const held = mergeTape([], [p(1, 10, 1, 'buy', 1), p(2, 11, 1, 'sell', 2)])
    expect(held.map((x) => x.seq)).toEqual([2, 1])
    const next = mergeTape(held, [p(3, 12, 1, 'buy', 3)])
    expect(next.map((x) => x.seq)).toEqual([3, 2, 1])
  })

  it('draws a print sent again once', () => {
    // A tab that reconnects is sent the daemon's whole tape again.
    const held = mergeTape([], [p(1, 10, 1, 'buy', 1), p(2, 11, 1, 'buy', 2)])
    const again = mergeTape(held, [p(1, 10, 1, 'buy', 1), p(2, 11, 1, 'buy', 2), p(3, 12, 1, 'buy', 3)])
    expect(again.map((x) => x.seq)).toEqual([3, 2, 1])
    expect(mergeTape(again, [p(2, 11, 1, 'buy', 2)])).toBe(again)
  })

  it('keeps no more than it is told to', () => {
    const many = Array.from({ length: 30 }, (_, i) => p(i + 1, 10, 1, 'buy', i))
    const kept = mergeTape([], many, 10)
    expect(kept).toHaveLength(10)
    expect(kept[0].seq).toBe(30)
    expect(kept[9].seq).toBe(21)
  })
})

describe('the minute flow', () => {
  it('splits the last minute by value and leaves older prints out', () => {
    const list = [
      p(3, 100, 3, 'buy', 60_000), // 300
      p(2, 100, 1, 'sell', 30_000), // 100
      p(1, 100, 50, 'sell', 0), // over a minute before now
    ]
    const f = flow(list, 70_000)
    expect(f.buy).toBe(300)
    expect(f.sell).toBe(100)
    expect(f.share).toBeCloseTo(0.75)
  })

  it('has no share when nothing traded', () => {
    expect(Number.isNaN(flow([], 1).share)).toBe(true)
  })

  it('values a print at price times size, and stamps it in UTC', () => {
    expect(notional(p(1, 2500, 0.4, 'buy', 0))).toBe(1000)
    expect(clockOf(Date.UTC(2026, 0, 1, 9, 5, 7))).toBe('09:05:07')
  })
})

describe('the side, the minimum and the unit', () => {
  const list = [
    p(4, 60_000, 10, 'buy', 4), // $600K
    p(3, 60_000, 0.01, 'sell', 3), // $600
    p(2, 60_000, 2, 'sell', 2), // $120K
    p(1, 60_000, 0.5, 'buy', 1), // $30K
  ]
  const seqs = (opts, shown) => listed(list, opts, shown).map((x) => x.seq)

  it('shows only prints at or over the minimum, and every print at 0', () => {
    expect(seqs({})).toEqual([4, 3, 2, 1])
    expect(seqs({ min: 100_000 })).toEqual([4, 2])
    expect(seqs({ min: 500_000 })).toEqual([4])
    expect(seqs({ min: 1_000_000 })).toEqual([])
  })

  it('shows only one side when asked, and both together with the minimum', () => {
    expect(seqs({ side: 'buy' })).toEqual([4, 1])
    expect(seqs({ side: 'sell' })).toEqual([3, 2])
    expect(seqs({ side: 'sell', min: 100_000 })).toEqual([2])
    expect(seqs({ side: 'buy', min: 1_000_000 })).toEqual([])
  })

  it('shows only prints under the maximum, and between both ends', () => {
    expect(seqs({ max: 100_000 })).toEqual([3, 1])
    // Under the line, not at it: $600K is not under $500K, $120K is.
    expect(seqs({ max: 500_000 })).toEqual([3, 2, 1])
    expect(seqs({ min: 10_000, max: 500_000 })).toEqual([2, 1])
    expect(seqs({ min: 10_000, max: 500_000, side: 'sell' })).toEqual([2])
  })

  it('gives up the other end when the two would hold nothing', () => {
    expect(withMin({ max: 50_000 }, 10_000)).toEqual({ min: 10_000, max: 50_000 })
    expect(withMin({ max: 50_000 }, 100_000)).toEqual({ min: 100_000, max: 0 })
    expect(withMax({ min: 100_000 }, 50_000)).toEqual({ min: 0, max: 50_000 })
    expect(withMax({ min: 100_000 }, 0)).toEqual({ min: 100_000, max: 0 })
  })

  it('names the range on the button', () => {
    expect(sizeRangeText(0, 0)).toBe('All sizes')
    expect(sizeRangeText(10_000, 0)).toBe('$10K+')
    expect(sizeRangeText(0, 50_000)).toBe('Under $50K')
    expect(sizeRangeText(10_000, 1_000_000)).toBe('$10K-$1M')
  })

  it('draws no more than it is told to', () => {
    expect(seqs({}, 2)).toEqual([4, 3])
    expect(seqs({ side: 'buy' }, 1)).toEqual([4])
  })

  it('writes a size in dollars or in the coin', () => {
    expect(sizeText(list[0], 'usd')).toBe('$600.0K')
    expect(sizeText(list[2], 'usd')).toBe('$120.0K')
    expect(sizeText(list[0], 'coin', 4)).toBe('10.0000')
  })
})

describe('the trades widget', () => {
  afterEach(cleanup)

  const draw = (over = {}) => render(
    <TradesTape
      frame={{ id: 'trades', title: 'Trades' }}
      symbol="ETHUSDC"
      setSymbol={() => {}}
      venue="hyperliquid"
      watch={[]}
      tape={{ key: 'hyperliquid:ETHUSDC', prints: [
        p(2, 3000, 50, 'sell', Date.now()),
        p(1, 3001, 0.5, 'buy', Date.now()),
      ] }}
      inst={{ price_dp: 1, qty_dp: 4, base: 'ETH' }}
      setMin={() => {}}
      setUnit={() => {}}
      {...over}
    />,
  ).container

  it('draws every print in its side, sized in dollars', () => {
    const c = draw()
    const rows = [...c.querySelectorAll('.tape-row')]
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveClass('sell')
    expect(rows[1]).toHaveClass('buy')
    expect(rows[0].querySelector('.tape-px')).toHaveTextContent('3,000.0')
    expect(rows[0].querySelector('.tape-qty')).toHaveTextContent('$150.0K')
    expect(rows[0]).toHaveAttribute('title', '50.0000 ETH')
  })

  it('sizes in the coin when asked, with the dollars on hover', () => {
    const c = draw({ unit: 'coin' })
    const row = c.querySelector('.tape-row')
    expect(row.querySelector('.tape-qty')).toHaveTextContent('50.0000')
    expect(row).toHaveAttribute('title', '$150,000')
  })

  it('turns the size column over when its unit is pressed, starting in dollars', () => {
    const set = vi.fn()
    const c = draw({ unit: undefined, setUnit: set })
    const btn = c.querySelector('.tape-size-head .tape-unit')
    expect(btn.textContent).toBe('$')
    expect(btn).toHaveAttribute('aria-label', 'Show sizes in ETH')
    fireEvent.click(btn)
    expect(set).toHaveBeenCalledWith('coin')
    cleanup()

    const back = vi.fn()
    const d = draw({ unit: 'coin', setUnit: back })
    const coinBtn = d.querySelector('.tape-size-head .tape-unit')
    expect(coinBtn).toHaveTextContent('ETH')
    fireEvent.click(coinBtn)
    expect(back).toHaveBeenCalledWith('usd')
  })

  it('lists only prints over the minimum', () => {
    const c = draw({ min: 100_000 })
    const rows = [...c.querySelectorAll('.tape-row')]
    expect(rows).toHaveLength(1) // the $150K sell, not the $1.5K buy
    expect(rows[0]).toHaveClass('sell')
  })

  it('says so when nothing is that big', () => {
    const c = draw({ min: 500_000 })
    expect(c.querySelectorAll('.tape-row')).toHaveLength(0)
    expect(c.querySelector('.empty-state')).toHaveTextContent('No trades of $500K or more yet.')
  })

  it('sets both ends of the size from one list, each under its own heading', () => {
    const setMin = vi.fn()
    const setMax = vi.fn()
    const c = draw({ min: 10_000, setMin, setMax })
    const btn = c.querySelector('[aria-label="Show only prints of these sizes"]')
    expect(btn.querySelector('.pick-now')).toHaveTextContent('$10K+')
    fireEvent.click(btn)
    const heads = [...c.querySelectorAll('.pick-head')].map((n) => n.textContent)
    expect(heads).toEqual(['Minimum', 'Maximum'])
    // The minimum and "No maximum" are both lit: one choice per heading.
    const lit = [...c.querySelectorAll('.pick-row.on')].map((n) => n.textContent)
    expect(lit).toEqual(['$10K+', 'No maximum'])

    const under = [...c.querySelectorAll('[role="option"]')].find((n) => n.textContent === 'Under $100K')
    fireEvent.mouseDown(under)
    expect(setMax).toHaveBeenLastCalledWith(100_000)
    expect(setMin).toHaveBeenLastCalledWith(10_000)
  })

  it('lists only prints inside the range, and says so when nothing is', () => {
    const c = draw({ min: 1_000, max: 100_000 })
    const rows = [...c.querySelectorAll('.tape-row')]
    expect(rows).toHaveLength(1) // the $1.5K buy, not the $150K sell
    expect(rows[0]).toHaveClass('buy')
    cleanup()

    const d = draw({ max: 1_000 })
    expect(d.querySelector('.empty-state')).toHaveTextContent('No trades under $1K yet.')
  })

  it('lists one side from its own picker, and says so when that side is empty', () => {
    const sells = draw({ side: 'sell' })
    const rows = [...sells.querySelectorAll('.tape-row')]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveClass('sell')
    cleanup()

    const set = vi.fn()
    const c = draw({ side: 'buy', min: 100_000, setSide: set })
    expect(c.querySelector('.empty-state')).toHaveTextContent('No buys of $100K or more yet.')
    fireEvent.click(c.querySelector('[aria-label="Show buys, sells or both"]'))
    const sellsRow = [...c.querySelectorAll('[role="option"]')].find((n) => n.textContent === 'Sells')
    // A Picker row is chosen on the press, before focus can leave the list.
    fireEvent.mouseDown(sellsRow)
    expect(set).toHaveBeenCalledWith('sell')
  })

  it('says there are no trades, the way the blotter says it, rather than drawing an empty list', () => {
    const c = draw({ tape: { key: '', prints: [] } })
    expect(c.querySelector('.empty-state')).toHaveTextContent('No trades yet.')
    expect(c.querySelector('.empty-state .empty-mark')).not.toBeNull()
  })

  it('changes its market from its own pair', async () => {
    const pick = vi.fn()
    const c = draw({ setSymbol: pick })
    const btn = c.querySelector('.wf-body .pair-select-btn')
    expect(btn).toHaveTextContent('ETHUSDC')
    fireEvent.click(btn)
    const row = await vi.waitFor(() => {
      const r = [...c.querySelectorAll('.sym-row')].find((n) => n.textContent.includes('BTCUSDC'))
      if (!r) throw new Error('no row yet')
      return r
    })
    fireEvent.click(row)
    expect(pick).toHaveBeenCalledWith('BTCUSDC')
  })
})

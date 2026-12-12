/**
 * An open position's return, one figure on the positions row and on the share
 * card.
 *
 * The row printed the price move and the card the return on the margin, so a
 * 10x long up 2% read +2.00% on the row and ROI +20.00% on the card made from
 * it. Both read roiOf now, which prints it the way Binance and MEXC do.
 */
import { describe, it, expect } from 'vitest'
import { pnlPct, roiOf } from '../src/shared/lib/money.js'
import { openCard } from '../src/features/account/SharePosition.jsx'

describe('roiOf', () => {
  it('is the profit over the initial margin, entry value over leverage', () => {
    // 1 ETH at 20x from 2000: 100 of margin. Down to 1800 is -200 on it.
    const p = { side: 'buy', qty: 1, entry: 2000, mark: 1800, upnl: -200, leverage: 20 }
    expect(roiOf(p)).toEqual({ pct: -200, roi: true })
  })

  it('is the price move, and says so, when the leverage is not known', () => {
    const p = { qty: 2, entry: 50, upnl: 10, leverage: 0 }
    expect(roiOf(p)).toEqual({ pct: pnlPct(p), roi: false })
    expect(roiOf({ qty: 0, entry: 50, upnl: 10 }).pct).toBeNaN()
  })

  it('is the figure the share card carries', () => {
    const p = { symbol: 'BTCUSDC', side: 'buy', qty: 0.1, entry: 91240, mark: 93064.8, upnl: 182.48, leverage: 10 }
    expect(roiOf(p).pct).toBeCloseTo(20, 6)
    expect(openCard(p, 0).pct).toBe(roiOf(p).pct)
  })
})

describe('pnlPct', () => {
  it('is the move against the notional, not the margin', () => {
    const p = { side: 'buy', qty: 1, entry: 2000, mark: 1800, upnl: -200, leverage: 20 }
    expect(pnlPct(p)).toBeCloseTo(-11.11, 2)
  })

  it('takes the entry when there is no mark yet, and nothing without either', () => {
    expect(pnlPct({ qty: 2, entry: 50, upnl: 10 })).toBeCloseTo(10, 6)
    expect(pnlPct({ qty: 0, entry: 50, upnl: 10 })).toBeNaN()
  })
})

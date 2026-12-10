/**
 * A position's profit or loss as a percentage, one figure everywhere it is
 * shown.
 *
 * The studio's panel had its own sum, multiplied by the leverage: an ETH long
 * read -45% in the panel and -10% in the positions row beside it. Both now
 * read pnlPct, which is the row's: against what the position is worth.
 */
import { describe, it, expect } from 'vitest'
import { pnlPct } from '../src/shared/lib/money.js'

describe('pnlPct', () => {
  it('is the move against the notional, not the margin', () => {
    // 1 ETH at 20x, 2000 down to 1800: -200 on 1800 of position.
    const p = { side: 'buy', qty: 1, entry: 2000, mark: 1800, upnl: -200, leverage: 20 }
    expect(pnlPct(p)).toBeCloseTo(-11.11, 2)
  })

  it('takes the entry when there is no mark yet, and nothing without either', () => {
    expect(pnlPct({ qty: 2, entry: 50, upnl: 10 })).toBeCloseTo(10, 6)
    expect(pnlPct({ qty: 0, entry: 50, upnl: 10 })).toBeNaN()
  })
})

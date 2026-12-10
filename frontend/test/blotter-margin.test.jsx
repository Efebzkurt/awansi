import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Blotter from '../src/features/account/Blotter.jsx'

/**
 * The margin cell on a position row, and what pressing it opens.
 *
 * An isolated position has a margin of its own, and this is the only place in
 * the terminal it can be changed. A cross position does not: it draws on the
 * whole account, so the same cell is a figure and nothing more.
 *
 * The figure itself is the venue's isolated wallet rather than the initial
 * margin beside it. They are the same number until somebody uses this control,
 * and then only one of them moves, which is the one the liquidation price is
 * worked from.
 */
const BTC = [{ max_notional: 300_000, max_leverage: 150, mmr: 0.004, cum: 0 }]

const ISOLATED = {
  venue: 'hyperliquid',
  symbol: 'BTCUSDT',
  side: 'buy',
  qty: 0.01,
  entry: 60_000,
  mark: 60_000,
  leverage: 10,
  liq: 54_216.8,
  margin_mode: 'isolated',
  margin: 60,
  iso_wallet: 100,
  upnl: 0,
  at_ms: 1,
  opened_ms: 1,
}

function panel(over = {}) {
  const onAdjustMargin = vi.fn().mockResolvedValue(undefined)
  const view = render(
    <Blotter
      orders={{}}
      positions={[ISOLATED]}
      venue="hyperliquid"
      dpFor={() => 1}
      onAdjustMargin={onAdjustMargin}
      freeFor={() => 500}
      tiersFor={() => BTC}
      {...over}
    />,
  )
  return { onAdjustMargin, view }
}

const marginCell = () => screen.queryByRole('button', { name: /margin behind this BTCUSDT position/i })

describe('the margin on a position row', () => {
  afterEach(cleanup)

  it('shows what the venue is holding behind an isolated position', () => {
    panel()
    // The isolated wallet, 100, and not the 60 of initial margin beside it.
    expect(marginCell()).toHaveTextContent('100.00')
  })

  // Nothing to press. The margin behind a cross position is the account's, and
  // a control that opened here would be offering a transfer the venue refuses.
  it('is a figure and not a control on a cross position', () => {
    panel({ positions: [{ ...ISOLATED, margin_mode: 'cross', iso_wallet: 0 }] })
    expect(marginCell()).toBeNull()
    expect(screen.getByText('60.00')).toBeInTheDocument()
  })

  it('opens the margin dialog on the market the row is in', () => {
    panel()
    fireEvent.click(marginCell())
    expect(screen.getByRole('dialog', { name: 'Position Margin, BTCUSDT' })).toBeInTheDocument()
  })

  it('sends the venue, the market and the signed amount', () => {
    const { onAdjustMargin } = panel()
    fireEvent.click(marginCell())
    fireEvent.change(screen.getByRole('textbox', { name: /How much margin to add/ }),
      { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: /Send to Exchange/ }))
    expect(onAdjustMargin).toHaveBeenCalledWith(ISOLATED, 40)
  })

  // The row and the controls in it are different acts. Pressing the row puts
  // that market on the chart alone, which is what makes its levels draggable;
  // pressing the margin opens the dialog. A press that did both would rearrange
  // the chart under somebody who asked for a box about money.
  it('opens the dialog without also charting the position alone', () => {
    const onFocusPosition = vi.fn()
    panel({ onFocusPosition })
    fireEvent.click(marginCell())
    expect(screen.getByRole('dialog', { name: 'Position Margin, BTCUSDT' })).toBeInTheDocument()
    expect(onFocusPosition).not.toHaveBeenCalled()
  })
})

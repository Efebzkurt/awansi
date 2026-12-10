import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Ticket from '../src/features/ticket/Ticket.jsx'

/**
 * The ticket on the chart's right is the ticket, and nothing else.
 *
 * A list of what the venue last filled used to hang under the ticket. It is
 * gone: the panel is for reading the price and sizing what you are about to do
 * about it, and a log of what already happened belongs with the rest of the
 * account, not between the ladder and the next order.
 */
const ACCOUNT = {
  venue: 'hyperliquid',
  stale: false,
  gate: vi.fn(),
  fills: [
    {
      venue_trade_id: 't1',
      venue: 'hyperliquid',
      symbol: 'BTCUSDT',
      side: 'buy',
      qty: 0.01,
      price: 60_000,
      realized_pnl: 12.5,
    },
  ],
}

const INSTRUMENT = { symbol: 'BTCUSDT', tick_size: 0.1, price_dp: 1, qty_dp: 3, min_qty: 0.001 }

function open(over = {}) {
  return render(
    <Ticket
      account={ACCOUNT}
      activeSymbol="BTCUSDT"
      activeQuote={{ bid: 59_999.9, ask: 60_000 }}
      activePrice={60_000}
      activeInstrument={INSTRUMENT}
      instBySym={{ BTCUSDT: INSTRUMENT }}
      leverage={10}
      setLeverage={vi.fn()}
      saveLeverage={vi.fn()}
      sizeUsd={100}
      setSizeUsd={vi.fn()}
      sizingBalance={1000}
      canTrade
      ticketLiq={{ long: 54_216.8, short: 65_000 }}
      marginMode="cross"
      me={{ authed: true }}
      owesSub={false}
      setConnectVenue={vi.fn()}
      setShowExchanges={vi.fn()}
      tipFor={() => ({})}
      {...over}
    />,
  )
}

describe('the ticket', () => {
  afterEach(cleanup)

  it('shows no list of fills, however many the account is holding', () => {
    open()
    expect(screen.queryByText('Fills')).toBeNull()
    expect(screen.queryByText('60000.0')).toBeNull()
    expect(screen.queryByText('+12.50')).toBeNull()
  })

  // One form. Visual drew the size alone and left the sending to the chart,
  // whose keys and menu aim an order with the same size anyway, so it went,
  // and with it the switch between the two.
  it('is the classic form, with Buy and Sell and no mode to choose', () => {
    open({ fireNow: vi.fn() })
    expect(screen.queryByRole('radio', { name: /visual/i })).toBeNull()
    expect(screen.queryByText('Visual')).toBeNull()
    expect(screen.queryByText('Classic')).toBeNull()
    expect(document.querySelector('.tk-classic')).not.toBeNull()
    expect(document.querySelector('.tk-buy')).not.toBeNull()
    expect(document.querySelector('.tk-sell')).not.toBeNull()
  })

  // The margin mode and the leverage are one row with no labels over them, at
  // the top of the form: over the price, which is over the size.
  it('puts the margin mode and leverage, unlabelled, over the price', () => {
    open({ fireNow: vi.fn(), setMarginMode: vi.fn() })
    expect(screen.queryByText('Margin Mode')).toBeNull()
    expect(screen.queryByText('Leverage')).toBeNull()
    const mode = screen.getByRole('button', { name: 'Margin mode, Cross' })
    const lev = screen.getByRole('button', { name: 'Leverage, 10x' })
    expect(mode.parentElement).toBe(lev.parentElement)
    const price = screen.getByLabelText('Limit price in USDC')
    const size = screen.getByLabelText('order size in USDC')
    const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after(lev, price)).toBe(true)
    expect(after(price, size)).toBe(true)
  })

  // The percentages are stops on the size line, as the leverage dialog draws
  // its multipliers, rather than a row of buttons under a bare line. The line's
  // far end, which its stops name only as percentages, is the Max Position row.
  it('sizes from stops on the line, and says what the far end is', () => {
    const setSizeUsd = vi.fn()
    open({ fireNow: vi.fn(), sizingBalance: { free: 100 }, sizeUsd: '', setSizeUsd })
    expect(document.querySelector('.tk-pct')).toBeNull()
    const labels = [...document.querySelectorAll('.tk-track .stop-tick')].map((n) => n.textContent)
    expect(labels).toEqual(['0%', '25%', '50%', '75%', '100%'])
    // The values only: no marks on a line this thin.
    expect(document.querySelector('.tk-track .stop-dot')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '25%' }))
    // A quarter of 100 free at 10x, less the room 100% keeps for the fee
    // and the fill, see affordableAt.
    expect(setSizeUsd).toHaveBeenCalledWith('248.25')
    expect(screen.getByText('Max Position').nextElementSibling.textContent).toContain('993.03')
  })
})

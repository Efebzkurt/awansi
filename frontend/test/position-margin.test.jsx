import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import PositionMargin from '../src/features/account/PositionMargin.jsx'

/**
 * Adding margin to an isolated position, or taking it off.
 *
 * The one control in this terminal that moves a position's liquidation price
 * without touching its size, which is the whole reason somebody opens it: so
 * the question it has to answer before anything is sent is where the price
 * would end up, not how many dollars are going across.
 *
 * The position is a real one: 0.01 BTC long at 60,000 on 10x isolated,
 * holding 60 USDT of margin, which the venue liquidates at 54,216.8.
 */
const BTC = [
  { max_notional: 300_000, max_leverage: 150, mmr: 0.004, cum: 0 },
  { max_notional: 800_000, max_leverage: 100, mmr: 0.005, cum: 300 },
]

const POSITION = {
  venue: 'hyperliquid',
  symbol: 'BTCUSDT',
  side: 'buy',
  qty: 0.01,
  entry: 60_000,
  mark: 60_000,
  leverage: 10,
  liq: 54_216.8,
  margin_mode: 'isolated',
  iso_wallet: 60,
  margin: 60,
}

function open(over = {}) {
  const onSend = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  const view = render(
    <PositionMargin
      position={POSITION}
      dp={1}
      free={500}
      tiers={BTC}
      onSend={onSend}
      onClose={onClose}
      {...over}
    />,
  )
  return { onSend, onClose, view, box: screen.getByRole('textbox') }
}

const confirm = () => screen.getByRole('button', { name: /Send to Exchange/ })
const type = (box, v) => fireEvent.change(box, { target: { value: v } })

describe('changing the margin behind an isolated position', () => {
  afterEach(cleanup)

  it('opens on the market, the margin the venue is holding and where it liquidates', () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Position Margin, BTCUSDT' })).toBeInTheDocument()
    expect(screen.getByText(/BTCUSDT Long 10x/)).toBeInTheDocument()
    // The venue's own two figures, not a pair worked out here.
    expect(screen.getByText('60.00 USDT')).toBeInTheDocument()
    expect(screen.getByText('54,216.8 USDT')).toBeInTheDocument()
  })

  it('sends what was typed as an amount to add', () => {
    const { onSend, box } = open()
    type(box, '40')
    fireEvent.click(confirm())
    expect(onSend).toHaveBeenCalledWith(40)
  })

  // The sign is the direction, all the way to the venue, so the same box read
  // the other way is the whole of a removal.
  it('sends the same figure negative once Remove is chosen', () => {
    const { onSend, box } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    type(box, '40')
    fireEvent.click(confirm())
    expect(onSend).toHaveBeenCalledWith(-40)
  })

  // Why anybody is here. 0.01 BTC long at 60,000 holding 90 USDT is taken when
  // what is left of that margin is the maintenance the first rung asks for:
  // 90 + 0.01(P - 60,000) = 0.01P x 0.004, so P is 51,204.82.
  it('says where the liquidation would move to before anything is sent', () => {
    const { box } = open()
    type(box, '30')
    expect(screen.getByText(/51,204.8/)).toBeInTheDocument()
  })

  // Taking margin off moves it the other way, and that is the direction worth
  // being sure about: it is the press that brings the liquidation closer.
  it('shows the price coming back toward the market when margin is taken off', () => {
    const { box } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    // 30 off leaves 30, and 30 + 0.01(P - 60,000) = 0.01P x 0.004 puts P at
    // 57,228.92.
    type(box, '30')
    expect(screen.getByText(/57,228.9/)).toBeInTheDocument()
  })

  // Nothing to send, so nothing to press: an empty box, a zero, and a figure
  // that is not one are all the same non-request.
  it('has nothing to send while the box is empty or zero', () => {
    const { onSend, box } = open()
    expect(confirm()).toBeDisabled()
    type(box, '0')
    expect(confirm()).toBeDisabled()
    fireEvent.click(confirm())
    expect(onSend).not.toHaveBeenCalled()
  })

  // The venue would refuse it, and the refusal would arrive as a venue code
  // about a balance. The figure is already on screen, so the answer is here.
  it('will not offer to add more margin than the account has free', () => {
    const { box } = open({ free: 20 })
    type(box, '40')
    expect(confirm()).toBeDisabled()
    expect(screen.getByText(/20.00 USDT/)).toBeInTheDocument()
    // The same figure is a fine removal: what the account has free has nothing
    // to do with what this position is already holding.
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(confirm()).toBeEnabled()
  })

  // The one removal that is certainly refused, and the only one this can know
  // about: what the venue will allow off is less than the wallet, by a
  // maintenance margin worked at a mark that moves, so everything short of the
  // whole of it is the exchange's answer to give.
  it('will not offer to take off more than the position is holding', () => {
    const { box } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    type(box, '60')
    expect(confirm()).toBeDisabled()
    type(box, '59')
    expect(confirm()).toBeEnabled()
  })

  // Nothing is claimed about an account whose sheet has not been read. The
  // check is skipped rather than made against a zero.
  it('checks nothing against a balance the venue has not reported', () => {
    const { box } = open({ free: undefined })
    type(box, '250')
    expect(confirm()).toBeEnabled()
  })

  // A refusal is read where the question was asked. The dialog stays put: the
  // amount is still in the box and the reason is under it.
  it('keeps the venue\'s refusal on screen and stays open', async () => {
    const onSend = vi.fn().mockRejectedValue(new Error('Isolated balance insufficient.'))
    const { onClose, box } = open({ onSend })
    type(box, '40')
    fireEvent.click(confirm())
    expect(await screen.findByText(/Isolated balance insufficient/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(box).toHaveValue('40')
  })

  it('closes on the cross, on Cancel and on Escape', () => {
    const { onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  // A market whose ladder this account has not been told cannot be projected,
  // and a dash is the honest answer. Everything else still works: the transfer
  // does not depend on the estimate.
  it('offers no projection without the market\'s ladder', () => {
    const { box } = open({ tiers: null })
    type(box, '30')
    expect(screen.queryByText(/51,204.8/)).not.toBeInTheDocument()
    expect(confirm()).toBeEnabled()
  })
})

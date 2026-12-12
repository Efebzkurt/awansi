import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import HeaderSize from '../src/app/HeaderSize.jsx'
import TicketWidget from '../src/features/ticket/TicketWidget.jsx'
import { moveTo, withTicketFrom, withoutTicket } from '../src/app/dock/dock.js'

// The ticket can be hidden from the desk by the eye on its tab, for somebody
// who aims every order on the chart and only sizes on the line. The header
// then draws the same line, and its own eye brings the ticket back.

afterEach(cleanup)

const inst = { max_leverage: 40, quote: 'USDC', step_size: 0.00001 }

function Harness({ free = 1000, leverage: lev0 = 10, onShow = () => {}, onLeverageDone = () => {} }) {
  const [qty, setQty] = useState('')
  const [leverage, setLeverage] = useState(lev0)
  return (
    <HeaderSize
      instrument={inst}
      balance={{ free }}
      leverage={leverage}
      onLeverage={setLeverage}
      onLeverageDone={onLeverageDone}
      qty={qty}
      onQty={setQty}
      onShow={onShow}
      tipFor={() => ({})}
    />
  )
}

describe('the size line in the header', () => {
  it('sizes at the same stops as the ticket, and says the figure', () => {
    render(<Harness />)
    fireEvent.click(screen.getByText('50%'))
    // affordableAt(1000, 10) halved and floored to the cent, as the ticket's
    // own 50% (see ticket-size-follows).
    expect(screen.getByText(/4,965\.17 USDC/)).toBeTruthy()
    expect(screen.getByText('50%').className).toContain('on')
  })

  it('drags', () => {
    render(<Harness />)
    const line = screen.getByLabelText('order size')
    fireEvent.change(line, { target: { value: '2000' } })
    expect(screen.getByText(/2,000\.00 USDC/)).toBeTruthy()
  })

  it('brings the ticket back from its eye', () => {
    const onShow = vi.fn()
    render(<Harness onShow={onShow} />)
    fireEvent.click(screen.getByLabelText('show the order ticket'))
    expect(onShow).toHaveBeenCalledOnce()
  })

  it('sets the leverage in the ticket\'s own dialog, saved on Save', () => {
    const onLeverageDone = vi.fn()
    render(<Harness onLeverageDone={onLeverageDone} />)
    fireEvent.click(screen.getByLabelText('Leverage, 10x'))
    fireEvent.change(screen.getByLabelText('leverage multiplier'), { target: { value: '20' } })
    fireEvent.click(screen.getByText('Save'))
    expect(onLeverageDone).toHaveBeenCalledWith(20)
    expect(screen.getByLabelText('Leverage, 20x')).toBeTruthy()
  })

  it('puts the leverage back on Cancel, and saves nothing', () => {
    const onLeverageDone = vi.fn()
    render(<Harness onLeverageDone={onLeverageDone} />)
    fireEvent.click(screen.getByLabelText('Leverage, 10x'))
    fireEvent.change(screen.getByLabelText('leverage multiplier'), { target: { value: '25' } })
    fireEvent.click(screen.getByText('Cancel'))
    expect(onLeverageDone).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Leverage, 10x')).toBeTruthy()
  })

  it('draws no line with nothing to size against', () => {
    render(<Harness free={0} />)
    expect(screen.queryByLabelText('order size')).toBeNull()
    expect(screen.getByLabelText('show the order ticket')).toBeTruthy()
  })
})

describe('the eye on the ticket', () => {
  const frame = { id: 'ticket', title: 'Order ticket', tipFor: () => ({}) }
  // The ticket's body is not what is under test, so it is left empty.
  vi.mock('../src/features/market/live.jsx', () => ({ LiveTicket: () => null }))

  it('hides it', () => {
    const onHide = vi.fn()
    render(<TicketWidget frame={frame} ticketProps={{ account: {} }} onHide={onHide} />)
    fireEvent.click(screen.getByLabelText('hide the order ticket'))
    expect(onHide).toHaveBeenCalledOnce()
  })

  it('is not there on the chart full screen, which has no header to size from', () => {
    render(<TicketWidget frame={frame} ticketProps={{ account: {} }} onHide={null} />)
    expect(screen.queryByLabelText('hide the order ticket')).toBeNull()
  })
})

describe('the dock with the ticket hidden', () => {
  it('draws without it', () => {
    expect(withoutTicket(['chart', 'ticket', 'book'])).toEqual(['chart', 'book'])
  })

  it('keeps it beside its neighbour through a move made while hidden', () => {
    const kept = ['chart', 'ticket', 'book', 'trades']
    const moved = moveTo(withoutTicket(kept), 'trades', 0)
    expect(moved).toEqual(['trades', 'chart', 'book'])
    expect(withTicketFrom(moved, kept)).toEqual(['trades', 'chart', 'ticket', 'book'])
  })

  it('puts it first when nothing it stood after is left', () => {
    const kept = ['ticket', 'chart', 'book']
    expect(withTicketFrom(['book', 'chart'], kept)).toEqual(['ticket', 'book', 'chart'])
  })

  it('leaves a dock that already holds it alone', () => {
    const d = ['chart', 'ticket']
    expect(withTicketFrom(d, ['ticket', 'chart'])).toBe(d)
  })
})

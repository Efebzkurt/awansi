import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ResizeAsk from '../src/features/ticket/ResizeAsk.jsx'

// Retyping what a stop is worth resizes the order under it, and the terminal
// asks before it does. The question is a dialog in the middle of the chart, and
// it is the terminal's dialog: the same shell the margin mode and leverage
// pickers open in, on the application's ground. It is mounted inside a pane, so
// a chart set to a black ground used to paint this box black too, which reads as
// a different program rather than a different chart.
//
// What it has to say is what is about to happen, and it has to say it in words:
// the stop does not move, the size does, and on a resting order an amendment
// goes to the exchange. See resizeSaid in features/ticket/levels.js.
function open(over = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <ResizeAsk
      zone="sl"
      money={35.5}
      level={76900}
      fromQty={0.5}
      toQty={1}
      entry={78000}
      dp={1}
      quoteAsset="USDT"
      staged={false}
      onConfirm={onConfirm}
      onClose={onClose}
      {...over}
    />,
  )
  return { onConfirm, onClose, view }
}

describe('the question before an order is resized', () => {
  afterEach(cleanup)

  it('is the terminal dialog the pickers use, not a box in the chart palette', () => {
    const { view } = open()
    const dialog = screen.getByRole('alertdialog')
    // .dlg is what takes the application's ground back inside a pane,
    // and dlg-ticket dlg-confirm is the shell of the cross and isolated picker.
    expect(dialog).toHaveClass('dlg', 'dlg-ticket', 'dlg-confirm')
    expect(view.container.querySelector('.resize-ask')).toBe(null)
  })

  it('says in words that the stop stays and the size is what changes', () => {
    open()
    expect(screen.getByText(
      'The SL stays at 76,900.0. The order will resize so a fill on SL loses 35.50 USDT.',
    )).toBeInTheDocument()
  })

  it('says an amendment goes to the exchange, and that nothing has traded', () => {
    open()
    expect(screen.getByText(
      'This amends the order at the exchange. Nothing has traded.',
    )).toBeInTheDocument()
  })

  it('says a plan sends nothing at all', () => {
    open({ staged: true })
    expect(screen.getByText(
      'Nothing is sent. This order is not at the exchange yet.',
    )).toBeInTheDocument()
  })

  it('shows the size it is coming from and going to, and what that is worth', () => {
    const { view } = open()
    const said = view.container.textContent
    expect(said).toContain('Size 0.500000')
    expect(said).toContain('1.000000')
    expect(said).toContain('Order 39,000.00')
    expect(said).toContain('78,000.00 USDT')
  })

  it('names which way the size goes on the button that does it', () => {
    open()
    expect(screen.getByRole('button', { name: 'Increase the Order' })).toBeInTheDocument()
    cleanup()
    open({ fromQty: 1, toQty: 0.5 })
    expect(screen.getByRole('button', { name: 'Reduce the Order' })).toBeInTheDocument()
  })

  it('resizes only from the action, which Enter reaches', () => {
    const { onConfirm, onClose } = open()
    expect(screen.getByRole('button', { name: 'Increase the Order' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Increase the Order' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('leaves the order alone from Cancel, the cross, Escape and the wash', () => {
    const { onConfirm, onClose, view } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.mouseDown(view.container.querySelector('.scrim'))
    expect(onClose).toHaveBeenCalledTimes(4)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('names the order itself when the entry is what was retyped', () => {
    open({ zone: 'entry', money: 100 })
    expect(screen.getByText(
      'The order will resize to be worth 100.00 USDT. Its entry stays at 78,000.0.',
    )).toBeInTheDocument()
  })
})

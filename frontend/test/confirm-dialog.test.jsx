import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ConfirmDialog from '../src/shared/ui/ConfirmDialog.jsx'

// The terminal's own yes or no, which stands in for window.confirm before the
// target and stop come off. What matters is that nothing but the action button
// says yes: Escape, the cross, Cancel and a press on the wash all say no.
function open() {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <ConfirmDialog
      title="Remove TP/SL"
      scope="BTCUSDT"
      detail="The position stays open with no TP or SL."
      action="Remove"
      onConfirm={onConfirm}
      onClose={onClose}
    />,
  )
  return { onConfirm, onClose, view }
}

describe('ConfirmDialog', () => {
  // No globals in this runner, so Testing Library cannot unmount on its own.
  afterEach(cleanup)

  it('asks the question about its market and says what happens', () => {
    open()
    expect(screen.getByRole('alertdialog', { name: 'Remove TP/SL, BTCUSDT' })).toBeInTheDocument()
    expect(screen.getByText('The position stays open with no TP or SL.')).toBeInTheDocument()
  })

  it('puts focus on the action, so Enter is yes the way it was', () => {
    open()
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus()
  })

  it('says yes only from the action', () => {
    const { onConfirm, onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says no from Cancel, the cross, Escape and the wash', () => {
    const { onConfirm, onClose, view } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.mouseDown(view.container.querySelector('.scrim'))
    expect(onClose).toHaveBeenCalledTimes(4)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('does not close on a press inside the dialog', () => {
    const { onClose } = open()
    fireEvent.mouseDown(screen.getByRole('alertdialog'))
    expect(onClose).not.toHaveBeenCalled()
  })
})

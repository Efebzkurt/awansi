import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import RiskEdit from '../src/features/ticket/RiskEdit.jsx'

// The box that stands in for a level's caption while its worth is retyped.
// Enter commits the figure and opens the question about resizing the order,
// and that question's action button takes focus as it opens: so the Enter that
// commits here has to be spent here. Left to the browser, the same press went
// on to the button that had just been focused and the order was resized with no
// question asked at all.
function open(over = {}) {
  const onCommit = vi.fn()
  const onClose = vi.fn()
  render(
    <RiskEdit
      what="stop"
      value="-20.00"
      quoteAsset="USDT"
      x={120}
      y={240}
      onCommit={onCommit}
      onClose={onClose}
      {...over}
    />,
  )
  return { onCommit, onClose, input: screen.getByRole('textbox') }
}

describe('retyping what a level is worth', () => {
  afterEach(cleanup)

  it('opens on the figure it stands in for, named and in the quote currency', () => {
    const { input } = open()
    expect(input).toHaveValue('-20.00')
    expect(input).toHaveFocus()
    expect(screen.getByText('Stop')).toBeInTheDocument()
    expect(screen.getByText('USDT')).toBeInTheDocument()
  })

  it('commits what was typed, unsigned, because the sign is which level this is', () => {
    const { onCommit, onClose, input } = open()
    fireEvent.change(input, { target: { value: '-35.5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledWith(35.5)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('spends the Enter that commits it, so it cannot also answer the question it opens', () => {
    const { input } = open()
    fireEvent.change(input, { target: { value: '35.5' } })
    // fireEvent returns false when the handler called preventDefault, which is
    // what stops the browser sending this same press on to whatever has focus
    // by the time it is done.
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
  })

  it('asks for nothing on an empty box or a figure of zero', () => {
    const { onCommit, onClose, input } = open()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommit).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('puts itself away on Escape, and on a press that lands somewhere else', () => {
    const { onCommit, onClose, input } = open()
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(onCommit).not.toHaveBeenCalled()
  })
})

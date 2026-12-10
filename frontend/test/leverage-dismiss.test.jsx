import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Size from '../src/features/ticket/Size.jsx'

// Only Save keeps a leverage. The cross, a click beside the dialog and Escape
// all closed it through the same path as Save, so a multiplier dragged to and
// walked away from was written to the exchange anyway.

afterEach(cleanup)

function dialog() {
  const onLeverage = vi.fn()
  const onLeverageDone = vi.fn()
  render(
    <Size
      instrument={{ max_leverage: 40, quote: 'USDT' }}
      price={100}
      balance={{}}
      leverage={5}
      onLeverage={onLeverage}
      onLeverageDone={onLeverageDone}
      qty=""
      onQty={() => {}}
      tipFor={() => ({})}
    />,
  )
  fireEvent.click(screen.getByText('5x'))
  fireEvent.change(screen.getByLabelText('leverage multiplier'), { target: { value: '20' } })
  return { onLeverage, onLeverageDone }
}

describe('closing the leverage dialog', () => {
  it('saves on Save', () => {
    const { onLeverageDone } = dialog()
    fireEvent.click(screen.getByText('Save'))
    expect(onLeverageDone).toHaveBeenCalledWith(20)
  })

  it('puts the multiplier back and saves nothing on the cross', () => {
    const { onLeverage, onLeverageDone } = dialog()
    fireEvent.click(screen.getByLabelText('close'))
    expect(onLeverageDone).not.toHaveBeenCalled()
    expect(onLeverage).toHaveBeenLastCalledWith(5)
    expect(screen.queryByText('Save')).toBeNull()
  })

  it('puts the multiplier back and saves nothing on a click beside it', () => {
    const { onLeverage, onLeverageDone } = dialog()
    fireEvent.mouseDown(document.querySelector('.dlg').parentElement)
    expect(onLeverageDone).not.toHaveBeenCalled()
    expect(onLeverage).toHaveBeenLastCalledWith(5)
  })

  it('puts the multiplier back and saves nothing on Cancel, left of Save', () => {
    const { onLeverage, onLeverageDone } = dialog()
    const cancel = screen.getByText('Cancel')
    expect(cancel.compareDocumentPosition(screen.getByText('Save')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(cancel)
    expect(onLeverageDone).not.toHaveBeenCalled()
    expect(onLeverage).toHaveBeenLastCalledWith(5)
    expect(screen.queryByText('Save')).toBeNull()
  })

  it('puts the multiplier back and saves nothing on Escape', () => {
    const { onLeverage, onLeverageDone } = dialog()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onLeverageDone).not.toHaveBeenCalled()
    expect(onLeverage).toHaveBeenLastCalledWith(5)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Size from '../src/features/ticket/Size.jsx'

// 50 typed on a 40x market: the field kept the 50, the track stayed on the last
// good number, and Enter set 40 without a word. It read as a field stuck on 5.

afterEach(cleanup)

function dialog() {
  const onLeverage = vi.fn()
  render(
    <Size
      instrument={{ max_leverage: 40, quote: 'USDT' }}
      price={100}
      balance={{}}
      leverage={5}
      onLeverage={onLeverage}
      qty=""
      onQty={() => {}}
      tipFor={() => ({})}
    />,
  )
  fireEvent.click(screen.getByText('5x'))
  return { field: screen.getByLabelText('leverage multiplier'), onLeverage }
}

describe('a leverage typed past the market ceiling', () => {
  it('goes red and says the ceiling while it is typed', () => {
    const { field, onLeverage } = dialog()
    fireEvent.change(field, { target: { value: '50' } })
    expect(field.className).toContain('over')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('status').textContent).toBe('Max leverage on this market is 40x')
    // The track shows what Enter will set, not the 5 that 50 passed through.
    expect(onLeverage).toHaveBeenLastCalledWith(40)
  })

  it('says nothing at or under it', () => {
    const { field } = dialog()
    fireEvent.change(field, { target: { value: '40' } })
    expect(field.className).not.toContain('over')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

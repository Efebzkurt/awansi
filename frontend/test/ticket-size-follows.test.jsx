import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import Size from '../src/features/ticket/Size.jsx'

// 100% picked with a position open, and then the position's PnL moved the
// free margin down: the size stayed the figure 100% had named a moment
// before, and the ticket said "That needs 2,415.10 USDC of margin and you
// have 2,405.71" about a size it had chosen itself. A share picked on the
// line is a share, so the size follows the balance until it is typed over.

afterEach(cleanup)

function Harness({ free, leverage = 10, qty0 = '' }) {
  const [qty, setQty] = useState(qty0)
  return (
    <Size
      instrument={{ max_leverage: 40, quote: 'USDC', step_size: 0.00001 }}
      price={100000}
      balance={{ free }}
      leverage={leverage}
      onLeverage={() => {}}
      qty={qty}
      onQty={setQty}
      tipFor={() => ({})}
    />
  )
}

// The figures are affordableAt's: free times leverage, less a taker's fee
// and a little room for the fill.
const field = () => screen.getByLabelText('order size in USDC')

describe('a size picked as a share of the balance', () => {
  it('follows free margin down and up, and never warns about itself', () => {
    const view = render(<Harness free={2415.1} />)
    fireEvent.click(screen.getByText('100%'))
    expect(field().value).toBe('23982.78')

    view.rerender(<Harness free={2405.71} />)
    expect(field().value).toBe('23889.53')
    expect(screen.queryByText(/of margin and you have/)).toBeNull()

    view.rerender(<Harness free={2420} />)
    expect(field().value).toBe('24031.44')
  })

  it('keeps the share at a new leverage', () => {
    const view = render(<Harness free={1000} />)
    fireEvent.click(screen.getByText('50%'))
    expect(field().value).toBe('4965.17')
    view.rerender(<Harness free={1000} leverage={20} />)
    expect(field().value).toBe('9881.18')
  })

  it('leaves a typed size alone', () => {
    const view = render(<Harness free={2415.1} />)
    fireEvent.click(screen.getByText('100%'))
    fireEvent.change(field(), { target: { value: '24151' } })
    view.rerender(<Harness free={2405.71} />)
    expect(field().value).toBe('24151')
    expect(screen.getByText(/of margin and you have/)).toBeTruthy()
  })

  it('leaves a size set from outside the ticket alone', () => {
    const view = render(<Harness free={1000} qty0="3000" />)
    view.rerender(<Harness free={900} qty0="3000" />)
    expect(field().value).toBe('3000')
  })
})

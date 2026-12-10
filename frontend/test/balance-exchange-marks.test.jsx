import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import Balance from '../src/features/account/Balance.jsx'

// The switch beside the balance was a bare chevron, which said nothing about
// what it opens. It now wears the mark of the exchange being traded, like a
// select showing its value, and still opens the menu of every connected one.

const balances = {
  propr: { venue: 'propr', assets: [{ asset: 'USDC', total: 5000 }] },
  hyperliquid: { venue: 'hyperliquid', assets: [{ asset: 'USDC', total: 42 }] },
  other: { venue: 'other', assets: [{ asset: 'USDT', total: 1 }] },
}

const marks = () => [...screen.getByLabelText('show connected exchanges').querySelectorAll('.bal-mark')]

afterEach(cleanup)

describe('the connected exchanges switch', () => {
  it('shows only the exchange being traded', () => {
    render(<Balance balances={balances} total={5043} venue="hyperliquid" streams={{}} connected={3} />)
    expect(marks().map((m) => m.dataset.venue)).toEqual(['hyperliquid'])
    expect(marks()[0].tagName).toBe('IMG')
  })

  it('follows the exchange when another is chosen', () => {
    const { rerender } = render(<Balance balances={balances} total={5043} venue="hyperliquid" streams={{}} connected={3} />)
    rerender(<Balance balances={balances} total={5043} venue="propr" streams={{}} connected={3} />)
    expect(marks().map((m) => m.dataset.venue)).toEqual(['propr'])
  })

  it('draws an exchange with no logo as its initial', () => {
    render(<Balance balances={balances} total={5043} venue="other" streams={{}} connected={3} />)
    const [m] = marks()
    expect(m.tagName).toBe('SPAN')
    expect(m.textContent).toBe('O')
  })

  it('still opens the menu, and says what it is', () => {
    render(<Balance balances={balances} total={5043} venue="hyperliquid" streams={{}} connected={3}
      tipFor={(t) => ({ 'data-tip': t })} />)
    const sw = screen.getByLabelText('show connected exchanges')
    expect(sw.getAttribute('data-tip')).toBe('Trading on Hyperliquid. Connected exchanges')
    fireEvent.click(sw)
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(screen.getByLabelText('hide connected exchanges').getAttribute('aria-expanded')).toBe('true')
  })

  // The menu used to list exchanges in the order they connected, so the one
  // being traded could be second or third. It leads the list now.
  it('lists the exchange being traded first in the menu', () => {
    render(<Balance balances={balances} total={5043} venue="hyperliquid" streams={{}} connected={3} />)
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    const heads = [...screen.getByRole('menu').querySelectorAll('.bal-venue-head .bal-row-k')].map((h) => h.textContent)
    expect(heads).toEqual(['Hyperliquid', 'Propr', 'Other'])
  })
})

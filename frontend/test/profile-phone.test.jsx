import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

// The recap under the calendar reads the history; nothing here is about it.
vi.mock('../src/shared/api/history.js', () => ({
  fetchHistory: vi.fn(async () => ({ rows: [], notices: [], covered: null, symbols: [], next: '' })),
}))

const { default: PnlCalendar } = await import('../src/features/profile/PnlCalendar.jsx')
const { compactUsd } = await import('../src/features/profile/amounts.jsx')
const { PhoneContext } = await import('../src/shared/lib/phone.js')

afterEach(cleanup)

describe('a figure for a narrow square', () => {
  it('drops the cents, and shortens thousands', () => {
    expect(compactUsd(2.41)).toBe('+$2.4')
    expect(compactUsd(28.48)).toBe('+$28')
    expect(compactUsd(-180.84)).toBe('-$181')
    expect(compactUsd(1234.5)).toBe('+$1.2K')
    expect(compactUsd(2_500_000)).toBe('+$2.5M')
    expect(compactUsd(0)).toBe('$0.0')
  })
})

describe('the calendar on a phone', () => {
  // Today made 180.84, by the profit series.
  const midnight = new Date()
  midnight.setHours(0, 0, 0, 0)
  const port = { all: { pnl: [[midnight.getTime(), '0'], [Date.now(), '180.84']], value: [] } }
  const today = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(midnight)

  it('writes a day without its cents, so it fits the square, and keeps the whole figure in its label', () => {
    render(
      <PhoneContext.Provider value>
        <PnlCalendar port={port} />
      </PhoneContext.Provider>,
    )
    const day = screen.getByRole('button', { name: `${today}: +$180.84` })
    expect(day.textContent).toContain('+$181')
  })

  it('writes the whole figure on the desk', () => {
    render(<PnlCalendar port={port} />)
    const day = screen.getByRole('button', { name: `${today}: +$180.84` })
    expect(day.textContent).toContain('+$180.84')
  })
})

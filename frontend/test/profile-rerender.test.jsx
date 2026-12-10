import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

// The account the terminal hands the profile changes on every tick of the
// live feed, several times a second. Every change re-drew the whole page, the
// calendar, its recap and the position history, which kept the main thread
// busy most of the time and made scrolling stutter. Only the balance card
// reads the account; nothing under it should draw again for a tick.

const fetchHistory = vi.hoisted(() => vi.fn())
vi.mock('../src/shared/api/history.js', () => ({ fetchHistory }))
const fetchPortfolio = vi.hoisted(() => vi.fn())
vi.mock('../src/shared/api/portfolio.js', () => ({ fetchPortfolio }))

const drawn = vi.hoisted(() => ({ calendar: 0 }))
vi.mock('../src/features/profile/PnlCalendar.jsx', () => ({
  default: function PnlCalendar() {
    drawn.calendar += 1
    return <div>calendar</div>
  },
}))

const { default: Profile } = await import('../src/features/profile/Profile.jsx')

afterEach(() => { cleanup(); fetchHistory.mockReset(); fetchPortfolio.mockReset(); drawn.calendar = 0 })

const me = { accounts: true, authed: true, venue: 'hyperliquid', user: { id: 'u1', username: 'trader' } }
const tipFor = () => ({})
const onDeposit = () => {}
const onWithdraw = () => {}
const account = (total) => ({
  connectedVenues: ['hyperliquid'],
  total,
  balances: { hyperliquid: { assets: [{ asset: 'USDC', total, free: total }] } },
})

describe('the profile on a live account', () => {
  it('redraws the balance for a tick and nothing under it', async () => {
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: null, symbols: [] })
    fetchPortfolio.mockResolvedValue({ day: { value: [], pnl: [] }, week: { value: [], pnl: [] } })
    const props = { me, tipFor, onDeposit, onWithdraw }
    const view = render(<Profile {...props} account={account(5.36)} />)
    await screen.findByText('calendar')
    await new Promise((r) => setTimeout(r, 0))
    const before = drawn.calendar

    for (const total of [5.37, 5.38, 5.39]) view.rerender(<Profile {...props} account={account(total)} />)

    // The balance and what is free to trade both follow the tick.
    expect(screen.getAllByText('$5.39')).toHaveLength(2)
    expect(drawn.calendar).toBe(before)
  })
})

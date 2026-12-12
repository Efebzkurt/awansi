import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

// What the history and portfolio routes answer is stood in for, so what is
// checked is the page.
const fetchHistory = vi.hoisted(() => vi.fn())
vi.mock('../src/shared/api/history.js', () => ({ fetchHistory }))
const fetchPortfolio = vi.hoisted(() => vi.fn())
vi.mock('../src/shared/api/portfolio.js', () => ({ fetchPortfolio }))

const { default: Profile } = await import('../src/features/profile/Profile.jsx')
const { default: TerminalHeader } = await import('../src/app/TerminalHeader.jsx')

afterEach(() => { cleanup(); fetchHistory.mockReset(); fetchPortfolio.mockReset(); localStorage.clear() })

const me = {
  accounts: true,
  authed: true,
  venue: 'hyperliquid',
  user: { id: 'u1' },
}

const account = {
  connectedVenues: ['hyperliquid'],
  total: 5.36,
  balances: { hyperliquid: { assets: [{ asset: 'USDC', total: 5.36, free: 4.1 }] } },
}

const portfolio = {
  day: { value: [[1000, '5.00'], [2000, '5.36']], pnl: [[1000, '0.0'], [2000, '0.25']] },
  week: { value: [[1000, '5.40']], pnl: [[1000, '0.10'], [1500, '-0.20'], [2000, '-0.05']] },
  month: { value: [], pnl: [] },
  all: { value: [[1000, '5.40']], pnl: [[1000, '0'], [2000, '1.5']] },
}

// A position taken back to flat, as /api/history/positions lists it.
const position = {
  id: 'p1', venue: 'hyperliquid', symbol: 'BTCUSDC', side: 'long',
  opened_ms: Date.now() - 3600000, closed_ms: Date.now() - 60000,
  closed_qty: '0.001', max_qty: '0.001', entry_price: '79000', close_price: '79500',
  closing_pnl: '0.5', fees: '0.06', funding: '-0.01', realized_pnl: '0.43',
}

// A recap figure by the name over it, and the line under it.
const figure = (scope, label) => scope.getByText(label).closest('.recap-cell').querySelector('dd.num').textContent
const under = (scope, label) => scope.getByText(label).closest('.recap-cell').querySelector('dd.recap-sub').textContent

function open(props = {}, history = null) {
  if (history) fetchHistory.mockImplementation(history)
  else fetchHistory.mockResolvedValue({ rows: [position], notices: [], covered: { from_ms: 0, to_ms: Date.now() }, symbols: ['BTCUSDC'] })
  fetchPortfolio.mockResolvedValue(portfolio)
  return render(
    <Profile me={me} account={account} tipFor={() => ({})} {...props} />,
  )
}

describe('the profile page', () => {
  it('shows the balance, the day\'s change under it and what is free to trade', async () => {
    open()
    expect(screen.getByText('$5.36')).toBeTruthy()
    expect(screen.getByText('Available to trade:')).toBeTruthy()
    expect(screen.getByText('$4.10')).toBeTruthy()
    // 0.25 made on a day that began at 5.00 is five percent.
    expect(await screen.findByText('+$0.25 (+5.00%)')).toBeTruthy()
    expect(screen.getByText('past 24 hours')).toBeTruthy()
  })

  // Money moves with the account's own wallet, on Hyperliquid's app: the key
  // this terminal holds cannot move it.
  it('sends deposits and withdrawals to Hyperliquid from the foot of the portfolio card', () => {
    open()
    for (const name of ['Deposit', 'Withdraw']) {
      const link = screen.getByRole('link', { name })
      expect(link.getAttribute('href')).toBe('https://app.hyperliquid.xyz/portfolio')
      expect(link.getAttribute('target')).toBe('_blank')
    }
  })

  it('says what trading made over the chosen period, a week to begin with', async () => {
    open()
    // From the week's first reading, 0.10, to its last, -0.05.
    expect(await screen.findByText('-$0.15')).toBeTruthy()
    expect(screen.getByText('Past week')).toBeTruthy()
    const period = within(screen.getByRole('group', { name: 'Period' }))
    fireEvent.click(period.getByRole('button', { name: 'ALL' }))
    expect(screen.getByText('+$1.50')).toBeTruthy()
    expect(screen.getByText('All time')).toBeTruthy()
    fireEvent.click(period.getByRole('button', { name: '1M' }))
    expect(screen.getByText('No trading in this period yet.')).toBeTruthy()
  })

  it('writes the period\'s move as a share of what the account held when it began', async () => {
    open()
    // -0.15 on the 5.40 the week began with.
    expect(await screen.findByText('-2.78%')).toBeTruthy()
    const period = within(screen.getByRole('group', { name: 'Period' }))
    fireEvent.click(period.getByRole('button', { name: 'ALL' }))
    // +1.50 on the same 5.40.
    expect(screen.getByText('+27.78%')).toBeTruthy()
    // A period with no reading of what the account held has no share to give.
    fireEvent.click(period.getByRole('button', { name: '1M' }))
    const card = within(screen.getByRole('heading', { name: 'Profit/Loss' }).closest('section'))
    expect(card.queryByText(/%$/)).toBeNull()
  })

  it('draws the chart in the open position\'s purple, whichever way the period went', async () => {
    const { container } = open()
    // The week ends down, which used to paint the line red.
    await screen.findByText('-$0.15')
    for (const sel of ['.pnl-line', '.pnl-area']) {
      const el = container.querySelector(sel)
      expect(el.classList.contains('down')).toBe(false)
      expect(el.classList.contains('up')).toBe(false)
    }
    const { applyTheme, T } = await import('../src/features/chart/lib/theme.js')
    applyTheme()
    expect(document.documentElement.style.getPropertyValue('--entryFilled')).toBe(T.entryFilled)
  })

  it('says which way the period went with a triangle, and writes the amount itself in white', async () => {
    open()
    const down = await screen.findByText('-$0.15')
    expect(down.classList.contains('down')).toBe(false)
    expect(down.querySelector('.pnl-trend.down')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('group', { name: 'Period' })).getByRole('button', { name: 'ALL' }))
    const up = screen.getByText('+$1.50')
    expect(up.classList.contains('up')).toBe(false)
    expect(up.querySelector('.pnl-trend.up')).toBeTruthy()
  })

  it('has a calendar of what each day made, a month to begin with', async () => {
    open()
    const cal = within(screen.getByRole('heading', { name: 'Calendar' }).closest('section'))
    const view = within(cal.getByRole('group', { name: 'Calendar view' }))
    expect(view.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true')
    expect(cal.getAllByText('Mon', { selector: '.cal-wd' })).toHaveLength(1)
    fireEvent.click(view.getByRole('button', { name: 'Year' }))
    expect(cal.getByText(String(new Date().getFullYear()), { selector: '.period-title' })).toBeTruthy()
    fireEvent.click(cal.getByRole('button', { name: 'Previous' }))
    expect(cal.getByText(String(new Date().getFullYear() - 1), { selector: '.period-title' })).toBeTruthy()
  })

  it('shows the positions closed on a day when the day is picked on the calendar, and the range again when it is let go', async () => {
    open()
    await screen.findByText('Long')
    const now = new Date()
    const name = new RegExp(`^${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}:`)
    const cal = within(screen.getByRole('heading', { name: 'Calendar' }).closest('section'))
    fireEvent.click(cal.getByRole('button', { name }))
    expect(cal.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    const asked = fetchHistory.mock.calls.at(-1)[1]
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    expect(asked.from).toBe(midnight)
    expect(asked.to).toBe(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1)
    // The history's range buttons step aside while a day stands in for them.
    const ranges = within(screen.getByRole('group', { name: 'range' }))
    expect(ranges.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(cal.getByRole('button', { name }))
    expect(cal.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false')
    expect(ranges.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('recaps the month running now under the calendar, across every market, and keeps to it when a day is picked', async () => {
    const fill = { id: 'f1', symbol: 'BTCUSDC', price: '79500', qty: '0.001', quote_qty: '79.5', at_ms: Date.now() - 60000 }
    const loser = { ...position, id: 'p2', realized_pnl: '-0.13' }
    open({}, async (kind) => ({
      rows: kind === 'trades' ? [fill, { ...fill, id: 'f2' }] : [position, loser],
      notices: [],
      covered: { from_ms: 0, to_ms: Date.now() },
      symbols: ['BTCUSDC'],
    }))
    await screen.findAllByText('Long')
    const now = new Date()
    const cal = within(screen.getByRole('heading', { name: 'Calendar' }).closest('section'))
    const month = now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

    // The month running now, before anything is pressed.
    let recap = within(screen.getByRole('region', { name: `Recap of ${month}` }))
    fireEvent.click(recap.getByRole('button', { name: 'Open all' }))
    await waitFor(() => expect(figure(recap, 'Total Profits')).toBe('+$0.43'))
    expect(figure(recap, 'Total Losses')).toBe('-$0.13')
    // Money in and out: both positions' size at entry, and that plus the 0.30 they made.
    expect(recap.getByRole('listitem', { name: 'Total Size: $158.00' })).toBeTruthy()
    expect(recap.getByRole('listitem', { name: 'Size + P&L: $158.30' })).toBeTruthy()
    expect(recap.getByText(/for every \$100 of size\./).textContent).toBe('You made $0.19 for every $100 of size.')
    // Break-even: an average win of 0.43 against an average loss of 0.13 needs 0.13 / 0.56 of the positions won.
    expect(recap.getByText(/wins to break even/).textContent).toBe('You need 23.2% wins to break even. You are at 50.0%, 26.8 points above.')
    expect(recap.getByText('Balance Change')).toBeTruthy()
    // How the two positions went: one won, one lost, both 0.001 BTC at 79,000.
    expect(figure(recap, 'Win Rate')).toBe('50.0%')
    expect(under(recap, 'Win Rate')).toBe('1 of 2 won')
    expect(figure(recap, 'Avg P&L per Trade')).toBe('+$0.15')
    expect(figure(recap, 'Largest Position')).toBe('$79.00')
    // Wins against losses, a row each: one of each, so the average and the
    // largest are the same two positions.
    expect(recap.getByRole('listitem', { name: 'Count: wins 1, losses 1' })).toBeTruthy()
    expect(recap.getByRole('listitem', { name: 'Average: wins +$0.43, losses -$0.13' })).toBeTruthy()
    expect(recap.getByRole('listitem', { name: 'Largest: wins +$0.43, losses -$0.13' })).toBeTruthy()
    // Two positions of one size share the smallest of the four tiers, its
    // return on the 158 traded, and leave the other three empty.
    const small = within(recap.getByRole('listitem', { name: 'Small positions' }))
    expect(small.getByText('+$0.30')).toBeTruthy()
    expect(small.getByText('+0.19% ROI')).toBeTruthy()
    expect(small.getByText('$79, 2 positions')).toBeTruthy()
    expect(within(recap.getByRole('listitem', { name: 'Largest positions' })).getByText('No positions')).toBeTruthy()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    expect(fetchHistory).toHaveBeenCalledWith('positions', expect.objectContaining({ venue: 'all', symbol: '', from: monthStart }))
    // Every figure is read from the positions; the fills are not asked for.
    expect(fetchHistory).not.toHaveBeenCalledWith('trades', expect.anything())

    // A day picked on the calendar narrows the position history, not the recap.
    const day = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    fireEvent.click(cal.getByRole('button', { name: new RegExp(`^${day}:`) }))
    expect(screen.queryByRole('region', { name: `Recap of ${day}` })).toBeNull()
    recap = within(screen.getByRole('region', { name: `Recap of ${month}` }))
    expect(figure(recap, 'Total Profits')).toBe('+$0.43')
  })

  it('steps the recap a month at a time from its own head, and no further on than the month running now', async () => {
    open()
    const now = new Date()
    const name = (d) => `Recap of ${d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`
    const cal = within(screen.getByRole('heading', { name: 'Calendar' }).closest('section'))
    let recap = within(screen.getByRole('region', { name: name(now) }))
    expect(recap.getByRole('button', { name: 'Next month' })).toBeDisabled()

    fireEvent.click(recap.getByRole('button', { name: 'Previous month' }))
    const before = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    recap = within(screen.getByRole('region', { name: name(before) }))
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledWith('positions', expect.objectContaining({
      venue: 'all',
      from: before.getTime(),
      to: new Date(now.getFullYear(), now.getMonth(), 1).getTime() - 1,
    })))
    // The calendar above stays on the month it was showing.
    expect(cal.getByText(now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }))).toBeTruthy()

    fireEvent.click(recap.getByRole('button', { name: 'Next month' }))
    expect(screen.getByRole('region', { name: name(now) })).toBeTruthy()
  })

  // A next page turned back, rate limited, was asked for again at once, and
  // again, without end: the daemon's budget went, then the session read, and
  // the page fell back to signed out.
  it('folds the recap into sections, the results and the money open to begin with, and remembers a fold', async () => {
    open()
    const recap = within(screen.getByRole('region', { name: /^Recap of / }))
    const head = (name) => recap.getByRole('button', { name })
    // The balance has no section here: the profit card's chart is the one.
    expect(recap.queryByRole('button', { name: 'Total Balance' })).toBeNull()
    expect(head('Results').getAttribute('aria-expanded')).toBe('true')
    expect(head('Capital and Expectancy').getAttribute('aria-expanded')).toBe('true')
    // Folded, a section shows its name and nothing from inside it.
    expect(head('Wins vs Losses').getAttribute('aria-expanded')).toBe('false')
    expect(recap.queryByText('Profit Factor')).toBeNull()
    expect(recap.queryByText('Max Drawdown')).toBeNull()
    expect(head('Wins vs Losses').textContent).toBe('Wins vs Losses')

    fireEvent.click(head('Wins vs Losses'))
    expect(recap.getByText('Profit Factor')).toBeTruthy()
    fireEvent.click(head('Results'))
    expect(recap.queryByText('Net Realized P&L')).toBeNull()

    // The next visit finds them as they were left.
    cleanup()
    open()
    const again = within(screen.getByRole('region', { name: /^Recap of / }))
    expect(again.getByText('Profit Factor')).toBeTruthy()
    expect(again.queryByText('Net Realized P&L')).toBeNull()
  })

  it('stops reading a period\'s further pages when one fails, rather than asking again at once', async () => {
    open({}, async (kind, args) => {
      if (args.cursor) throw new Error('too many requests; slow down')
      return { rows: [position], notices: [], covered: null, symbols: [], next: kind === 'positions' ? 'c1' : '' }
    })
    const recap = within(screen.getByRole('region', { name: /^Recap of / }))
    expect(await recap.findByText('too many requests; slow down')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 200))
    const paged = fetchHistory.mock.calls.filter(([, a]) => a.cursor)
    expect(paged).toHaveLength(1)
  })

  it('keeps the recap on its month when the calendar moves on, and asks nothing about a month still to come', async () => {
    open()
    const cal = within(screen.getByRole('heading', { name: 'Calendar' }).closest('section'))
    fireEvent.click(cal.getByRole('button', { name: 'Next' }))
    const now = new Date()
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1)
    expect(screen.getByRole('region', { name: `Recap of ${now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}` })).toBeTruthy()
    expect(fetchHistory).not.toHaveBeenCalledWith('positions', expect.objectContaining({ from: next.getTime() }))
  })

  it('lists the position history on every exchange under the cards, not the trades', async () => {
    open()
    expect(screen.getByRole('heading', { name: 'Position History' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Trade History' })).toBeNull()
    expect(await screen.findByText('Long')).toBeTruthy()
    expect(screen.getByText('Realized PnL')).toBeTruthy()
    expect(fetchHistory).toHaveBeenCalledWith('positions', expect.objectContaining({ venue: 'all' }))
    // The trades are read for the recap's volume alone, never for this list.
    expect(fetchHistory).not.toHaveBeenCalledWith('trades', expect.objectContaining({ symbol: expect.stringMatching(/./) }))
  })

  it('says why the chart is missing when the history cannot be read', async () => {
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: null, symbols: [] })
    fetchPortfolio.mockRejectedValue(new Error('Your profit history could not be loaded from Hyperliquid. Please try again in a moment.'))
    render(<Profile me={me} account={account} tipFor={() => ({})} />)
    expect(await screen.findByText(/could not be loaded from Hyperliquid/)).toBeTruthy()
    // Under the balance, nothing at all: the chart's card says why once.
    expect(screen.queryByText(/past 24 hours/)).toBeNull()
    expect(document.querySelector('.prof-sub')).toBeNull()
  })

  it('asks nothing on a terminal with no account, and says why', () => {
    render(<Profile me={{ ...me, authed: false, user: null }} account={account} tipFor={() => ({})} />)
    expect(screen.getByText(/started without an account/)).toBeTruthy()
    expect(fetchHistory).not.toHaveBeenCalled()
    expect(fetchPortfolio).not.toHaveBeenCalled()
  })

  // The account is unknown until the daemon answers, and the page read that
  // as no account for as long as the question took, then the profile in its
  // place.
  it('draws its own shape while it is still asking whose terminal it is', () => {
    const { rerender } = render(
      <Profile me={{ ...me, authed: false, user: null }} loading account={account} tipFor={() => ({})} />,
    )
    expect(screen.queryByText(/started without an account/)).toBeNull()
    expect(screen.getByRole('status', { name: 'Reading your profile' })).toHaveAttribute('aria-busy', 'true')
    expect(fetchHistory).not.toHaveBeenCalled()
    expect(fetchPortfolio).not.toHaveBeenCalled()

    rerender(<Profile me={{ ...me, authed: false, user: null }} account={account} tipFor={() => ({})} />)
    expect(screen.queryByRole('status', { name: 'Reading your profile' })).toBeNull()
    expect(screen.getByText(/started without an account/)).toBeTruthy()
  })
})

describe('the header on the profile', () => {
  const header = (view, onBack = () => {}, accounts = false) => render(
    <TerminalHeader
      me={{ ...me, accounts }} account={{ ...account, venue: 'hyperliquid', streams: {}, refreshBalances: () => {}, setVenue: () => {} }}
      online silentMs={0} worstStatus={{ connected: true }}
      dock={['chart', 'book']} onAddWidget={() => {}} setConnectVenue={() => {}} setShowExchanges={() => {}}
      tipFor={() => ({})}
      view={view} onBack={onBack}
    />,
  )

  it('is the terminal\'s, with neither the widget menu nor a back button in its corner', () => {
    header('profile')
    expect(screen.queryByRole('button', { name: 'Add Widget' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Back to Terminal' })).toBeNull()
  })

  it('takes the mark back to the terminal, as a real link', () => {
    const onBack = vi.fn()
    header('profile', onBack)
    const mark = screen.getByRole('link', { name: /Awansi/ })
    expect(mark.getAttribute('href')).toBe('/')
    fireEvent.click(mark)
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  // The phone's account menu had a Profile row and the desk's had none: the
  // profile was only behind a press on the handle, which nothing said was a
  // way there.
  // In a tab of its own, so the desk is left as it is.
  it('has a Profile row in the account menu on the desk, opening the profile in a new tab', () => {
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    header('terminal', undefined, true)
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }))
    expect(opened).toHaveBeenCalledWith('/profile', '_blank')
    expect(location.pathname).toBe('/')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  // The profile tab opened from the desk closes itself on the way back,
  // putting the reader on that desk rather than starting a second one.
  it('closes a profile tab the desk opened, on the way back', () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    const was = window.opener
    window.opener = { closed: false }
    const onBack = vi.fn()
    header('profile', onBack, true)
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back to Trading' }))
    expect(close).toHaveBeenCalledTimes(1)
    // jsdom's spy leaves the window open, as a browser that declines does,
    // and the page goes back in this tab instead.
    expect(onBack).toHaveBeenCalledTimes(1)
    window.opener = was
  })

  it('has Back to Trading in its place on the profile', () => {
    const onBack = vi.fn()
    header('profile', onBack, true)
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    expect(screen.queryByRole('button', { name: 'Profile' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to Trading' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('keeps the widget menu on the desk', () => {
    header('terminal')
    expect(screen.getByRole('button', { name: 'Add Widget' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Back to Terminal' })).toBeNull()
  })
})

// Propr is an exchange of its own, so the profile reads one exchange at a time:
// its balance, its profit and its positions, never the two mixed.
describe('the profile with two exchanges', () => {
  const both = {
    connectedVenues: ['hyperliquid', 'propr'],
    venue: 'hyperliquid',
    total: 5.36,
    balances: {
      hyperliquid: { venue: 'hyperliquid', asset: 'USDC', assets: [{ asset: 'USDC', total: 5.36, free: 4.1 }] },
      propr: { venue: 'propr', asset: 'USDC', assets: [{ asset: 'USDC', total: 4999.81, free: 4999.81 }] },
    },
  }

  // With Propr the only exchange there was no choice to make, the page read
  // the venue as none, and offered Hyperliquid's deposit to a Propr account.
  it('offers no deposit or withdrawal when Propr is the only exchange', () => {
    open({ account: { ...both, connectedVenues: ['propr'], venue: 'propr' } })
    expect(screen.queryByRole('link', { name: 'Deposit' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Withdraw' })).toBeNull()
  })

  it('offers no choice with one exchange', () => {
    open()
    expect(screen.queryByRole('group', { name: 'Exchange' })).toBeNull()
  })

  it('starts on the exchange the terminal is on and switches to Propr whole', async () => {
    const { container } = open({ account: both })
    const balance = () => container.querySelector('.prof-bal').textContent
    const pick = screen.getByRole('group', { name: 'Exchange' })
    expect(within(pick).getByRole('button', { name: 'Hyperliquid' }).getAttribute('aria-pressed')).toBe('true')
    expect(balance()).toBe('$5.36')
    await waitFor(() => expect(fetchPortfolio).toHaveBeenCalledWith('hyperliquid'))

    fireEvent.click(within(pick).getByRole('button', { name: 'Propr' }))
    expect(balance()).toBe('$4,999.81')
    // Propr's money is the firm's: nothing goes in or out from here. Asked
    // of the links they are; asked of a button, this passed with them there.
    expect(screen.queryByRole('link', { name: 'Deposit' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Withdraw' })).toBeNull()
    await waitFor(() => expect(fetchPortfolio).toHaveBeenLastCalledWith('propr'))
    await waitFor(() => expect(fetchHistory).toHaveBeenLastCalledWith('positions', expect.objectContaining({ venue: 'propr' })))
  })
})

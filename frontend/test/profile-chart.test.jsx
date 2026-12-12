import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import TimeChart from '../src/features/profile/TimeChart.jsx'
import { niceTicks, timeTicks } from '../src/features/profile/axes.js'

const fetchHistory = vi.hoisted(() => vi.fn())
vi.mock('../src/shared/api/history.js', () => ({ fetchHistory }))
const fetchPortfolio = vi.hoisted(() => vi.fn())
vi.mock('../src/shared/api/portfolio.js', () => ({ fetchPortfolio }))
const { default: Profile } = await import('../src/features/profile/Profile.jsx')

afterEach(() => { cleanup(); fetchHistory.mockReset(); fetchPortfolio.mockReset() })

// Local times, so the days are the reader's days whatever zone the suite runs in.
const at = (y, m, d, h = 0) => new Date(y, m - 1, d, h).getTime()

describe('the profile chart\'s axes', () => {
  it('marks round dollars inside the range', () => {
    expect(niceTicks(12230, 12510, 4)).toEqual([12250, 12300, 12350, 12400, 12450, 12500])
    expect(niceTicks(0.2, 1.1, 4)).toEqual([0.2, 0.4, 0.6, 0.8, 1])
    expect(niceTicks(5, 5)).toEqual([])
  })

  it('marks every day across a week, on local midnights', () => {
    const { kind, ticks } = timeTicks(at(2026, 11, 2), at(2026, 11, 9) - 1, 700)
    expect(kind).toBe('day')
    expect(ticks).toEqual([2, 3, 4, 5, 6, 7, 8].map((d) => at(2026, 11, d)))
  })

  it('marks hours across a single day, and fewer days once the width runs short', () => {
    expect(timeTicks(at(2026, 11, 6), at(2026, 11, 7) - 1, 1000).kind).toBe('hour')
    const narrow = timeTicks(at(2026, 11, 1), at(2026, 12, 1) - 1, 900)
    expect(narrow.kind).toBe('day')
    expect(narrow.ticks[1] - narrow.ticks[0]).toBeGreaterThan(24 * 3600e3)
  })

  it('marks months across a year', () => {
    const { kind, ticks } = timeTicks(at(2026, 1, 1), at(2027, 1, 1) - 1, 1000)
    expect(kind).toBe('month')
    expect(ticks[0]).toBe(at(2026, 1, 1))
    expect(ticks[1]).toBe(at(2026, 2, 1))
  })
})

describe('a line over time', () => {
  // A plot of a given width from the left edge, which jsdom does not lay out.
  const wide = (w = 1000) => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top: 0, width: w, height: 300, right: w, bottom: 300, x: 0, y: 0 })
  afterEach(() => vi.restoreAllMocks())

  const line = [[at(2026, 11, 2), 0], [at(2026, 11, 4), -2], [at(2026, 11, 8), 3]]

  it('writes signed dollars up its side, holds zero with a dashed line, and marks the days along its foot', () => {
    // Room for eight labels: a day each across six days, where a wider plot
    // would mark the hours between them.
    wide(450)
    const { container } = render(<TimeChart line={line} zero label="pnl" />)
    const ys = [...container.querySelectorAll('.tc-y span')].map((e) => e.textContent)
    expect(ys).toContain('$0')
    expect(ys.some((t) => t.startsWith('-$'))).toBe(true)
    expect(container.querySelector('.pnl-zero')).toBeTruthy()
    const xs = [...container.querySelectorAll('.tc-x span')].map((e) => e.textContent)
    expect(xs).toEqual(['2 Nov', '3 Nov', '4 Nov', '5 Nov', '6 Nov', '7 Nov', '8 Nov'])
    // A line across the plot at every mark, both ways.
    expect(container.querySelectorAll('.tc-grid').length).toBe(xs.length + ys.length)
  })

  it('hands the reading nearest the pointer up, and nothing once the pointer leaves', () => {
    wide()
    const onRead = vi.fn()
    const { container } = render(<TimeChart line={line} zero onRead={onRead} label="pnl" />)
    const plot = container.querySelector('.tc-plot')
    // A third of the way across six days is the 4th, the second reading.
    fireEvent.mouseMove(plot, { clientX: 333 })
    expect(onRead).toHaveBeenLastCalledWith(line[1])
    expect(container.querySelector('.pnl-dot')).toBeTruthy()
    fireEvent.mouseLeave(plot)
    expect(onRead).toHaveBeenLastCalledWith(null)
    expect(container.querySelector('.pnl-dot')).toBeNull()
  })

  // On a slow machine the clearing effect landed after the first pointer
  // move and wiped the reading it had just handed up. Nothing is cleared on
  // the way in; a new line still starts unread.
  it('clears the reading for a new line, and never on the way in', () => {
    wide()
    const onRead = vi.fn()
    const { container, rerender } = render(<TimeChart line={line} zero onRead={onRead} label="pnl" />)
    expect(onRead).not.toHaveBeenCalled()
    fireEvent.mouseMove(container.querySelector('.tc-plot'), { clientX: 333 })
    expect(onRead).toHaveBeenLastCalledWith(line[1])
    rerender(<TimeChart line={line} zero onRead={onRead} label="pnl" />)
    expect(onRead).toHaveBeenLastCalledWith(line[1])
    rerender(<TimeChart line={line.slice(1)} zero onRead={onRead} label="pnl" />)
    expect(onRead).toHaveBeenLastCalledWith(null)
    expect(container.querySelector('.pnl-dot')).toBeNull()
  })
})

describe('the profit card', () => {
  const now = Date.now()
  const H = 3600e3
  const portfolio = {
    day: { value: [], pnl: [] },
    week: { value: [[now - 100 * H, '5.40']], pnl: [[now - 100 * H, '0.10'], [now - 50 * H, '-0.20'], [now - H, '-0.05']] },
    month: { value: [], pnl: [] },
    all: { value: [], pnl: [] },
  }
  const me = { accounts: true, authed: true, venue: 'hyperliquid', user: { id: 'u1' } }
  const account = { connectedVenues: ['hyperliquid'], total: 5, balances: {} }

  function open() {
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: null, symbols: [] })
    fetchPortfolio.mockResolvedValue(portfolio)
    render(<Profile me={me} account={account} tipFor={() => ({})} onDeposit={() => {}} onWithdraw={() => {}} />)
    return within(screen.getByRole('heading', { name: 'Profit/Loss' }).closest('section'))
  }

  it('puts the reading under the pointer in the headline with when it was, and the period back when it leaves', async () => {
    const card = open()
    await card.findByText('-$0.15')
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ left: 0, top: 0, width: 1000, height: 300, right: 1000, bottom: 300, x: 0, y: 0 })
    const plot = document.querySelector('.prof-pnl .tc-plot')
    // Halfway across is the middle reading, 0.30 down from where the week began.
    fireEvent.mouseMove(plot, { clientX: 500 })
    const headline = () => document.querySelector('.prof-pnl-figure').textContent
    expect(headline()).toMatch(/^-\$0\.30 \w{3},? \d{1,2} \w{3}, \d\d:\d\d$/)
    expect(card.queryByText('Past week')).toBeNull()
    expect(document.querySelector('.prof-pnl .prof-sub').classList.contains('hold')).toBe(true)
    fireEvent.mouseLeave(plot)
    expect(headline()).toBe('-$0.15 Past week')
    vi.restoreAllMocks()
  })

  it('keeps its period buttons, and has a button beside them for the whole screen', async () => {
    const card = open()
    await card.findByText('-$0.15')
    const period = card.getByRole('group', { name: 'Period' })
    const full = card.getByRole('button', { name: 'Full screen' })
    expect(period.parentElement).toBe(full.parentElement)
  })

  // A browser that refuses the request, as a phone's Safari does for anything
  // but a video, still gets the card over the whole window.
  it('lays itself over the window when the browser will not go full screen, and Escape takes it back', async () => {
    const proto = HTMLElement.prototype
    const had = proto.requestFullscreen
    proto.requestFullscreen = () => Promise.reject(new Error('refused'))
    try {
      const card = open()
      await card.findByText('-$0.15')
      fireEvent.click(card.getByRole('button', { name: 'Full screen' }))
      const leave = await card.findByRole('button', { name: 'Leave full screen' })
      expect(leave.closest('.prof-pnl').classList.contains('full')).toBe(true)
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(await card.findByRole('button', { name: 'Full screen' })).toBeTruthy()
    } finally {
      proto.requestFullscreen = had
    }
  })
})

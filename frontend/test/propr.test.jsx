import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ProprPane from '../src/features/propr/ProprPane.jsx'
import ChallengeRules from '../src/features/propr/Challenge.jsx'
import { asLoss, asSigned, challengeFigures } from '../src/features/propr/challenge.js'

afterEach(cleanup)

// What /api/propr/challenge answered for the demo account on the probe day,
// after a round trip that cost 0.04 in fees net of an eight cent gain.
const demo = {
  label: 'Free Trial 5,000', status: 'active',
  initial: 5000, balance: 4999.955508, equity: 4999.955508,
  target_equity: 5500, drawdown_floor: 4700, drawdown_type: 'static',
  day_start: 5000, daily_floor: 4850,
  profit_target_pct: 10, max_drawdown_pct: 6, max_daily_loss_pct: 3,
}

describe('challenge figures', () => {
  it('reads as Propr\'s own screen did', () => {
    const f = challengeFigures(demo)
    expect(f.daily.limit).toBe(150)
    expect(f.drawdown.limit).toBe(300)
    expect(f.daily.left).toBeCloseTo(149.96, 2)
    expect(f.drawdown.left).toBeCloseTo(299.96, 2)
    expect(f.target.gain).toBe(500)
    expect(f.warn).toBe(false)
    expect(f.breached).toBe(false)
  })

  it('counts drawdown and daily loss from 0 down to the limit', () => {
    // Up on the day and on the account: nothing lost.
    const up = challengeFigures({ ...demo, equity: 5100, day_start: 5100, daily_floor: 4947 })
    expect(up.drawdown.lost).toBe(0)
    expect(up.daily.lost).toBe(0)
    // 120 under the start: 120 of each limit is gone.
    const down = challengeFigures({ ...demo, equity: 4880 })
    expect(down.drawdown.lost).toBeCloseTo(120, 6)
    expect(down.daily.lost).toBeCloseTo(120, 6)
    // Past the floor it is more than the limit, and says so.
    expect(challengeFigures({ ...demo, equity: 4600 }).drawdown.lost).toBe(400)
  })

  // A day that began under the starting size has a smaller limit: Propr sets it
  // as a share of the start-of-day balance, so 3% of 4,900 is 147, not 150.
  it('sizes the daily limit from the day start', () => {
    const f = challengeFigures({ ...demo, equity: 4900, day_start: 4900, daily_floor: 4753 })
    expect(f.daily.limit).toBeCloseTo(147, 6)
    expect(f.daily.left).toBeCloseTo(147, 6)
  })

  it('warns with a quarter of a limit left, and says when one is breached', () => {
    expect(challengeFigures({ ...demo, equity: 4880 }).warn).toBe(true)
    expect(challengeFigures({ ...demo, equity: 4849 }).breached).toBe(true)
  })

  it('writes a loss room with a minus, and nothing left as a plain zero', () => {
    expect(asLoss(150)).toBe('-150.00')
    expect(asLoss(1234.5)).toBe('-1,234.50')
    expect(asLoss(0)).toBe('0.00')
    expect(asLoss(0.001)).toBe('0.00')
    expect(asLoss(-3)).toBe('0.00')
  })

  it('draws nothing without figures', () => {
    const { container } = render(<ChallengeRules figures={null} />)
    expect(container.innerHTML).toBe('')
  })

  it('draws the three rules', () => {
    render(<ChallengeRules figures={challengeFigures(demo)} />)
    expect(screen.getByText('Profit Target')).toBeTruthy()
    expect(screen.getByText('-0.04 / -150.00')).toBeTruthy()
    expect(screen.getByText('-0.04 / -300.00')).toBeTruthy()
  })

  // A day in profit shows the profit, not a flat zero: the floor stays where
  // the day began, so 40 up on a 150 limit is 190 of room.
  it('shows a day in profit as a gain on the daily loss', () => {
    const up = challengeFigures({ ...demo, balance: 5040, equity: 5040 })
    expect(up.daily.pnl).toBeCloseTo(40, 6)
    expect(up.daily.left).toBeCloseTo(190, 6)
    render(<ChallengeRules figures={up} />)
    expect(screen.getByText('+40.00 / -150.00')).toBeTruthy()
    expect(asSigned(40)).toBe('+40.00')
    expect(asSigned(-12.5)).toBe('-12.50')
    expect(asSigned(0.001)).toBe('0.00')
    expect(asSigned(-0.001)).toBe('0.00')
  })
})

describe('the Propr pane', () => {
  const account = (over = {}) => ({
    connections: [], busy: false,
    connect: vi.fn(async () => ({})), verify: vi.fn(async () => ({})), disconnect: vi.fn(async () => ({})),
    ...over,
  })

  it('sends the pasted key as both halves of the credential', async () => {
    const a = account()
    render(<ProprPane account={a} />)
    fireEvent.change(screen.getByLabelText('Propr API key'), { target: { value: '  pk_live_abc  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await Promise.resolve()
    expect(a.connect).toHaveBeenCalledWith({ venue: 'propr', api_key: 'pk_live_abc', api_secret: 'pk_live_abc' })
  })

  it('shows the connected challenge and the way out', () => {
    const a = account({ connections: [{ venue: 'propr', status: 'ok', key_last4: 'HNCg',
      permissions: { note: 'Trading Free Trial 5,000' } }] })
    render(<ProprPane account={a} />)
    expect(screen.getByText('Free Trial 5,000')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Propr' }))
    expect(a.disconnect).toHaveBeenCalledWith('propr')
  })
})

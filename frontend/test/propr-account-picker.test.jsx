/**
 * Moving between Propr challenges from the balance menu.
 *
 * One key holds every challenge its owner has, and Propr's own site moves
 * between them. The terminal traded one by a rule, the newest paid, so a
 * second challenge bought on 2026-12-07 could not be traded at all. Where the
 * key holds more than one, the challenge's name in Propr's block of the
 * "Connected exchanges" menu is a select.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../src/shared/api/account.js', () => ({ proprAccounts: vi.fn(async () => ({ accounts: [] })) }))

import AccountPicker, { accountOptions } from '../src/features/propr/AccountPicker.jsx'
import ChallengeRules from '../src/features/propr/Challenge.jsx'
import ProprPane from '../src/features/propr/ProprPane.jsx'
import Balance from '../src/features/account/Balance.jsx'
import { challengeFigures } from '../src/features/propr/challenge.js'

afterEach(cleanup)

const silver = { account_id: 'A', label: 'Silver 50,000', balance: 49210.5, trial: false, started_at: '2026-11-01', trading: true }
const trial = { account_id: 'B', label: 'Free Trial 5,000', balance: 5000, trial: true, started_at: '2026-12-07', trading: false }

describe('the Propr account picker', () => {
  it('is nothing with one challenge, so the name is drawn as before', () => {
    render(<AccountPicker accounts={[silver]} onChoose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Propr account' })).toBeNull()
  })

  it('offers every challenge, with the boxed select look, and passes on the one chosen', () => {
    const onChoose = vi.fn()
    render(<AccountPicker accounts={[trial, silver]} onChoose={onChoose} />)
    const btn = screen.getByRole('button', { name: 'Propr account' })
    expect(btn.textContent).toContain('Silver 50,000')
    // Without it the button was the browser's own white one, in 1.9.17.
    expect(btn.classList.contains('sel-btn')).toBe(true)
    fireEvent.click(btn)
    fireEvent.mouseDown(screen.getByRole('option', { name: /Free Trial 5,000/ }))
    expect(onChoose).toHaveBeenCalledWith('B', 'Free Trial 5,000')
  })

  it('does nothing when the one traded is chosen again', () => {
    const onChoose = vi.fn()
    render(<AccountPicker accounts={[trial, silver]} onChoose={onChoose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Propr account' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /Silver 50,000/ }))
    expect(onChoose).not.toHaveBeenCalled()
  })

  it('lists each with when it started and its balance, and the button says the name', () => {
    expect(accountOptions([silver])).toEqual([{
      value: 'A', label: 'Silver 50,000 \u00b7 1 Nov \u00b7 49,210.50 USDC', button: 'Silver 50,000',
    }])
  })

  // Two free trials, both "Free Trial 5,000", told apart only by balance in
  // 1.9.18. The date says which is which, on the button as well.
  it('tells two challenges of one name apart by when they started', () => {
    const older = { ...trial, account_id: 'C', started_at: '2026-11-30T20:31:11Z', balance: 4792.41 }
    const opts = accountOptions([trial, older])
    expect(opts.map((o) => o.label)).toEqual([
      'Free Trial 5,000 \u00b7 7 Dec \u00b7 5,000.00 USDC',
      'Free Trial 5,000 \u00b7 30 Nov \u00b7 4,792.41 USDC',
    ])
    expect(opts.map((o) => o.button)).toEqual(['Free Trial 5,000, 7 Dec', 'Free Trial 5,000, 30 Nov'])
  })
})

describe('in the balance menu', () => {
  const figures = challengeFigures({
    label: 'Silver 50,000', status: 'active', initial: 50000, balance: 49210.5, equity: 49210.5,
    target_equity: 55000, drawdown_floor: 45000, daily_floor: 48710.5, day_start: 49210.5,
  })

  // The row is a button that switches the terminal to Propr, and a button
  // holds no other button: the picker sits in Propr's block, under its row,
  // in place of the challenge's name.
  it('draws the picker under Propr\'s row, never inside it', () => {
    render(
      <Balance
        balances={{ propr: { venue: 'propr', asset: 'USDC', assets: [{ asset: 'USDC', total: 49210.5 }] } }}
        total={0}
        venue="propr"
        streams={{}}
        connected={1}
        onSelect={() => {}}
        apart={new Set(['propr'])}
        under={{
          propr: (
            <ChallengeRules as="div" figures={figures}
              name={<AccountPicker accounts={[trial, silver]} onChoose={() => {}} />} />
          ),
        }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /connected exchanges/i }))
    const pick = screen.getByRole('button', { name: 'Propr account' })
    expect(pick.closest('.bal-venue-block')).toBeTruthy()
    expect(pick.parentElement.closest('button')).toBeNull()
    expect(screen.queryByText('Silver 50,000', { selector: '.chal-name' })).toBeNull()
  })
})

describe('the Exchanges dialog', () => {
  it('names the challenge traded, as the key\'s note has it', () => {
    render(<ProprPane account={{
      busy: false, verify: vi.fn(), disconnect: vi.fn(),
      connections: [{ venue: 'propr', status: 'ok', key_last4: 'abcd', permissions: { note: 'Trading Free Trial 5,000' } }],
    }} />)
    expect(screen.getByText('Free Trial 5,000')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Propr account' })).toBeNull()
  })
})

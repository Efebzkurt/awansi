import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import Account from '../src/features/auth/Account.jsx'

// The account menu: which Hyperliquid account this terminal trades, the way
// to the exchanges dialog, the profile, and Hyperliquid's own app for money.

const me = { accounts: true, authed: true, venue: 'hyperliquid', user: { id: 'u1' } }
const ADDRESS = '0x5a17e0c3b1d94f2a86c0e7f1b3d5a9c2e4f6b8d1'

afterEach(cleanup)

function menu(props = {}) {
  const onConnect = vi.fn()
  render(<Account me={me} venue="hyperliquid" connected address={ADDRESS} onConnect={onConnect} {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'Account' }))
  return onConnect
}

describe('the account menu', () => {
  // On a terminal nobody else uses, the account is the address the wallet
  // and Hyperliquid's app show, not a name made up for it.
  it('names the account by its address, with no username or email', () => {
    menu()
    const text = screen.getByRole('menu').textContent
    expect(text).toContain('0x5a17\u2026b8d1')
    expect(text).not.toMatch(/@|user_/)
    expect(screen.getByRole('link', { name: '0x5a17\u2026b8d1' }).getAttribute('title')).toBe(ADDRESS)
  })

  it('says to connect a wallet before there is an address', () => {
    menu({ connected: false, address: '' })
    expect(screen.getByRole('menu').textContent).toContain('Not connected')
  })

  it('opens the exchanges dialog from the connected exchange and shuts the menu', () => {
    const onConnect = menu()
    fireEvent.click(screen.getByRole('button', { name: 'Hyperliquid' }))
    expect(onConnect).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  // `me` is read once, when the page opens. Switched to another exchange
  // since, the row named the one the page opened on.
  it('names the exchange the terminal is on, not the one the page opened on', () => {
    render(<Account me={{ ...me, venue: 'propr' }} venue="hyperliquid" connected onConnect={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    expect(screen.getByRole('button', { name: 'Hyperliquid' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Propr' })).toBeNull()
  })

  it('offers Connect when nothing is connected', () => {
    const onConnect = menu({ connected: false, address: '' })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(onConnect).toHaveBeenCalledTimes(1)
  })

  // From the desk the profile opens in a tab of its own, so the charts are
  // not torn down to look at the account. It used to replace the desk.
  it('opens the profile in a new tab from the desk, and shuts the menu', () => {
    history.replaceState(null, '', '/')
    menu()
    const link = screen.getByRole('link', { name: '0x5a17\u2026b8d1' })
    expect(link.getAttribute('href')).toBe('/profile')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('opener')
    fireEvent.click(link)
    expect(location.pathname).toBe('/')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('stays in this tab when the address is pressed on the profile itself', () => {
    history.replaceState(null, '', '/profile')
    menu()
    const link = screen.getByRole('link', { name: '0x5a17\u2026b8d1' })
    expect(link.getAttribute('target')).toBeNull()
    fireEvent.click(link)
    expect(location.pathname).toBe('/profile')
    history.replaceState(null, '', '/')
  })

  // On Propr the money is the firm's, and its account is on Propr's app. The
  // menu sent a Propr desk to Hyperliquid's deposit page.
  it('sends a desk on Propr to Propr, not to Hyperliquid', () => {
    menu({ venue: 'propr' })
    expect(screen.queryByRole('link', { name: 'Deposit & Withdraw' })).toBeNull()
    const link = screen.getByRole('link', { name: 'Open Propr' })
    expect(link.getAttribute('href')).toBe('https://app.propr.xyz')
    expect(link.getAttribute('target')).toBe('_blank')
  })

  // Money moves with the account's own wallet on Hyperliquid: the key held
  // here cannot, so the menu sends there rather than opening a dialog.
  it('sends deposits and withdrawals to Hyperliquid in a new tab', () => {
    menu()
    const link = screen.getByRole('link', { name: 'Deposit & Withdraw' })
    expect(link.getAttribute('href')).toBe('https://app.hyperliquid.xyz/portfolio')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noreferrer')
  })

  // A daemon started with --auth=none has no account to show, and no sign-in
  // to offer in its place.
  it('draws nothing without an account', () => {
    const { container } = render(<Account me={{ authed: false, accounts: false }} venue="hyperliquid" />)
    expect(container.textContent).toBe('')
  })
})

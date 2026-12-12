import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import Account from '../src/features/auth/Account.jsx'
import { openTab, PAGES } from '../src/app/router.js'

// Awansi's own window has no tabs. A profile opened "in a new tab" from it
// landed in a bare second window, so in the window it opens in place, as on
// the phone. In a browser it still gets a tab of its own.

const me = { accounts: true, authed: true, venue: 'propr', user: { id: 'u1' } }
const ADDRESS = '0x5a17e0c3b1d94f2a86c0e7f1b3d5a9c2e4f6b8d1'

afterEach(() => {
  cleanup()
  delete window.chrome
  vi.restoreAllMocks()
  history.replaceState(null, '', '/')
})

function inTheWindow() {
  window.chrome = { webview: {} }
}

describe('the profile in Awansi\'s window', () => {
  it('opens from the account menu in place, not in a new window', () => {
    inTheWindow()
    history.replaceState(null, '', '/')
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<Account me={me} venue="propr" connected address={ADDRESS} onConnect={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    const link = screen.getByRole('link', { name: '0x5a17…b8d1' })
    expect(link.getAttribute('target')).toBeNull()
    fireEvent.click(link)
    expect(location.pathname).toBe('/profile')
    expect(opened).not.toHaveBeenCalled()
  })

  it('opens from the header\'s button in place too', () => {
    inTheWindow()
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    openTab(PAGES.profile)
    expect(location.pathname).toBe('/profile')
    expect(opened).not.toHaveBeenCalled()
  })

  it('still gets a tab of its own in a browser', () => {
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    openTab(PAGES.profile)
    expect(opened).toHaveBeenCalledWith('/profile', '_blank')
    expect(location.pathname).toBe('/')
  })
})

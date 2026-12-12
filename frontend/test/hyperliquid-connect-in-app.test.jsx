import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import HyperliquidConnect from '../src/features/exchanges/HyperliquidConnect.jsx'

// Awansi's own window has no wallet extensions. Its Connect with Wallet opens
// the terminal in the reader's browser, where the wallet is, and reads the
// connections again when the window has the focus back.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.chrome
  delete window.ethereum
})

describe('Connect with Wallet in the window', () => {
  it('opens the terminal in the browser and says so', async () => {
    window.chrome = { webview: {} }
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    const refreshConnections = vi.fn()
    render(<HyperliquidConnect account={{ busy: false, connectWith: vi.fn(), refreshConnections }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Connect with Wallet' }))
    await screen.findByText(/Awansi has opened there/)

    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toContain('/api/desktop/open')
    expect(JSON.parse(init.body)).toEqual({ url: `${location.origin}/` })

    window.dispatchEvent(new Event('focus'))
    await waitFor(() => expect(refreshConnections).toHaveBeenCalled())
  })

  it('uses a wallet on the page where there is one, as a browser does', () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    window.ethereum = { request: vi.fn(() => new Promise(() => {})) }
    render(<HyperliquidConnect account={{ busy: false, connectWith: vi.fn() }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Wallet' }))
    expect(window.ethereum.request).toHaveBeenCalledWith({ method: 'eth_requestAccounts' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

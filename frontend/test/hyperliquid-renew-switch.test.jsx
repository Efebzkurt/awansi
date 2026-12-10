import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../src/shared/api/account.js', () => ({
  mintHyperliquidAgent: vi.fn(async () => ({ typed_data: typed() })),
  approveHyperliquidAgent: vi.fn(async () => ({})),
}))

const api = await import('../src/shared/api/account.js')
const { default: HyperliquidConnect } = await import('../src/features/exchanges/HyperliquidConnect.jsx')

// Renew with Wallet approves an API wallet for whichever account the wallet
// has selected. With two accounts in one wallet, the one selected was not
// the one connected, and the renew quietly moved the terminal onto the other
// account: its balance, its positions, and the first account's key replaced.
// Now a different account is named and asked about before anything is minted
// or signed.

const HELD = '0x5a17e0c3b1d94f2a86c0e7f1b3d5a9c2e4f6b8d1'
const OTHER = '0x7c3e9a1b5d2f4e6a8c0b1d3f5a7e9c2b4d6f8a10'

function typed() {
  return {
    types: { EIP712Domain: [{ name: 'name', type: 'string' }] },
    primaryType: 'HyperliquidTransaction:ApproveAgent',
    domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: '0x1' },
    message: {},
  }
}

function wallet(selected) {
  const eth = {
    request: vi.fn(async ({ method }) => {
      if (method === 'eth_requestAccounts') return [selected]
      if (method === 'eth_chainId') return '0x1'
      if (method === 'eth_signTypedData_v4') return '0xsig'
      throw new Error(`unexpected ${method}`)
    }),
  }
  window.ethereum = eth
  return eth
}

const account = () => ({ busy: false, connectWith: vi.fn((_venue, submit) => submit()), connect: vi.fn() })
const signed = (eth) => eth.request.mock.calls.some(([a]) => a.method === 'eth_signTypedData_v4')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  delete window.ethereum
})

describe('renewing with the wallet on another account', () => {
  it('names both accounts and mints nothing until the switch is confirmed', async () => {
    const eth = wallet(OTHER)
    render(<HyperliquidConnect account={account()} renew held={HELD} />)
    fireEvent.click(screen.getByRole('button', { name: 'Renew with Wallet' }))

    const ask = await screen.findByRole('alertdialog', { name: 'Switch account' })
    expect(ask.textContent).toContain('0x7c3e\u20268a10')
    expect(ask.textContent).toContain('0x5a17\u2026b8d1')
    expect(api.mintHyperliquidAgent).not.toHaveBeenCalled()
    expect(signed(eth)).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Switch to 0x7c3e\u20268a10' }))
    await vi.waitFor(() => expect(api.approveHyperliquidAgent).toHaveBeenCalledWith('0xsig'))
    expect(api.mintHyperliquidAgent).toHaveBeenCalledWith(OTHER, 1)
  })

  it('leaves the connected account alone when the switch is cancelled', async () => {
    const eth = wallet(OTHER)
    render(<HyperliquidConnect account={account()} renew held={HELD} />)
    fireEvent.click(screen.getByRole('button', { name: 'Renew with Wallet' }))
    await screen.findByRole('alertdialog', { name: 'Switch account' })

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api.mintHyperliquidAgent).not.toHaveBeenCalled()
    expect(signed(eth)).toBe(false)
    // Cancelling is an answer, not a failure: nothing red under the button.
    expect(document.querySelector('.form-error')).toBeNull()
    expect((await screen.findByRole('button', { name: 'Renew with Wallet' })).disabled).toBe(false)
  })

  it('asks nothing when the wallet is on the connected account, in any case', async () => {
    wallet(HELD.toUpperCase().replace('0X', '0x'))
    render(<HyperliquidConnect account={account()} renew held={HELD} />)
    fireEvent.click(screen.getByRole('button', { name: 'Renew with Wallet' }))
    await vi.waitFor(() => expect(api.approveHyperliquidAgent).toHaveBeenCalled())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('asks nothing on a first connect, where there is no account to switch from', async () => {
    wallet(OTHER)
    render(<HyperliquidConnect account={account()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Wallet' }))
    await vi.waitFor(() => expect(api.approveHyperliquidAgent).toHaveBeenCalled())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  // Closing the dialog with the question open must not leave the approval
  // waiting forever, holding the lock every tab takes to approve.
  it('lets go of the approval when it is closed with the question open', async () => {
    wallet(OTHER)
    const { unmount } = render(<HyperliquidConnect account={account()} renew held={HELD} />)
    fireEvent.click(screen.getByRole('button', { name: 'Renew with Wallet' }))
    await screen.findByRole('alertdialog', { name: 'Switch account' })
    unmount()
    await new Promise((r) => setTimeout(r, 20))
    expect(api.mintHyperliquidAgent).not.toHaveBeenCalled()
  })
})

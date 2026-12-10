import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../src/shared/api/account.js', () => ({
  mintHyperliquidAgent: vi.fn(),
  approveHyperliquidAgent: vi.fn(async () => ({})),
}))

const api = await import('../src/shared/api/account.js')
const { default: HyperliquidConnect } = await import('../src/features/exchanges/HyperliquidConnect.jsx')
const { browserWallet, connectError } = await import('../src/features/exchanges/connect.js')
const { forWallet } = await import('../src/shared/lib/wallet.js')

const OWNER = '0x5a17e0c3b1d94f2a86c0e7f1b3d5a9c2e4f6b8d1'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  delete window.ethereum
})

const typed = () => ({
  types: {
    EIP712Domain: [{ name: 'name', type: 'string' }],
    'HyperliquidTransaction:ApproveAgent': [{ name: 'hyperliquidChain', type: 'string' }, { name: 'nonce', type: 'uint64' }],
  },
  primaryType: 'HyperliquidTransaction:ApproveAgent',
  domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: '0x1', salt: '0x00',
    verifyingContract: '0x0000000000000000000000000000000000000000' },
  message: { hyperliquidChain: 'Mainnet', nonce: '1791399015868' },
})

// A browser wallet on chain `chain`, answering the three calls the connect
// makes and recording them.
function wallet(chain = '0x1') {
  const calls = []
  const eth = {
    request: vi.fn(async ({ method, params }) => {
      calls.push({ method, params })
      if (method === 'eth_requestAccounts') return [OWNER]
      if (method === 'eth_chainId') return chain
      if (method === 'eth_signTypedData_v4') return '0xsig'
      throw new Error(`unexpected ${method}`)
    }),
  }
  window.ethereum = eth
  return { eth, calls }
}

const account = () => ({ busy: false, connectWith: vi.fn((_venue, submit) => submit()), connect: vi.fn(async () => {}) })

describe('typed data for a browser wallet', () => {
  it('makes the chain id a number and drops the salt, without touching the original', () => {
    const t = typed()
    const out = forWallet(t)
    expect(out.domain.chainId).toBe(1)
    expect(out.domain.salt).toBeUndefined()
    expect(t.domain.chainId).toBe('0x1')
    expect(t.domain.salt).toBe('0x00')
  })
})

describe('connecting with the browser wallet', () => {
  // A wallet refuses typed data naming another chain than the one it is on,
  // so the approval is minted for the wallet's own chain.
  it('mints for the wallet account on its own chain, and hands back its signature', async () => {
    api.mintHyperliquidAgent.mockResolvedValue({ typed_data: typed() })
    const { calls } = wallet('0xa4b1')
    render(<HyperliquidConnect account={account()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Wallet' }))
    await vi.waitFor(() => expect(api.approveHyperliquidAgent).toHaveBeenCalledWith('0xsig'))
    expect(api.mintHyperliquidAgent).toHaveBeenCalledWith(OWNER, 42161)
    const sign = calls.find((c) => c.method === 'eth_signTypedData_v4')
    expect(sign.params[0]).toBe(OWNER)
    expect(JSON.parse(sign.params[1]).domain.chainId).toBe(1)
  })

  it('says what to do when the browser has no wallet', async () => {
    render(<HyperliquidConnect account={account()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Connect with Wallet' }))
    await screen.findByText(/No wallet was found in this browser/)
    expect(api.mintHyperliquidAgent).not.toHaveBeenCalled()
    expect(() => browserWallet({})).toThrow(/MetaMask or Rabby/)
  })

  it('says the wallet declined, rather than quoting it', () => {
    expect(connectError({ code: 4001, message: 'User rejected the request.' }))
      .toBe('The request was declined in the wallet.')
  })

  // A brand new wallet is the usual case, and Hyperliquid's own sentence for
  // it does not say what to do.
  it('says to deposit first when Hyperliquid has never seen the account funded', () => {
    expect(connectError(new Error('Hyperliquid did not approve the API wallet: Must deposit before performing actions.')))
      .toMatch(/Deposit on app\.hyperliquid\.xyz/)
  })
})

describe('connecting with a pasted key', () => {
  it('sends the address and the key as a Hyperliquid credential, trimmed', async () => {
    const acct = account()
    render(<HyperliquidConnect account={acct} />)
    fireEvent.click(screen.getByRole('button', { name: 'Paste an API wallet key instead' }))
    fireEvent.change(screen.getByLabelText('Account address'), { target: { value: ` ${OWNER} ` } })
    fireEvent.change(screen.getByLabelText('API wallet private key'), { target: { value: '0xabc ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(acct.connect).toHaveBeenCalledWith(
      { venue: 'hyperliquid', api_key: OWNER, api_secret: '0xabc' }))
    expect(api.mintHyperliquidAgent).not.toHaveBeenCalled()
  })

  it('cannot be sent half filled', () => {
    render(<HyperliquidConnect account={account()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Paste an API wallet key instead' }))
    fireEvent.change(screen.getByLabelText('Account address'), { target: { value: OWNER } })
    expect(screen.getByRole('button', { name: 'Connect' }).disabled).toBe(true)
  })
})

import * as api from '../../shared/api/account.js'
import { forWallet } from '../../shared/lib/wallet.js'

// The lock every tab of this terminal takes before it approves an API wallet.
const LOCK = 'awansi.hyperliquid.connect'

// A renew stopped because the switch to another account was cancelled. An
// answer, not a failure, so it is shown as nothing.
export const SWITCH_DECLINED = 'switch-declined'

/**
 * Run `fn` while no other tab of this terminal is running it.
 *
 * Two tabs approving at once would make two agents under one name, and
 * Hyperliquid keeps only the newer, leaving the account holding a key that
 * was already replaced. The server keeps one approval at a time per account
 * as well; this saves the second one from being sent at all. A browser
 * without Web Locks runs it unguarded.
 *
 * Not reentrant, as Web Locks are not: nothing run under it may take it again.
 */
export function oneTabAtATime(fn) {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return locks?.request ? locks.request(LOCK, fn) : fn()
}

/**
 * The browser's wallet: MetaMask, Rabby, or any other that puts an EIP-1193
 * provider on the page. Throws, in words, when there is none.
 */
export function browserWallet(w = typeof window !== 'undefined' ? window : undefined) {
  const eth = w?.ethereum
  if (!eth?.request) {
    throw new Error('No wallet was found in this browser. Install MetaMask or Rabby, '
      + 'or paste an API wallet key instead.')
  }
  return eth
}

/**
 * Approve an API wallet with the browser's wallet, in one go.
 *
 * Asks the wallet for its account and the chain it is on, mints the API wallet
 * on the server for that account, has the wallet sign the approval, and hands
 * the signature to the server, which sends it to Hyperliquid and keeps the key.
 *
 * The chain is the wallet's own. Hyperliquid accepts a signature made on any
 * chain and is told which, and a wallet refuses to sign typed data whose
 * domain names a chain other than the one it is on.
 *
 * `held` is the account connected now, on a renew. The API wallet is for
 * whichever account the wallet has selected, so when that is another one,
 * `confirmSwitch(held, address)` is asked before anything is minted or
 * signed, and a no ends it with SWITCH_DECLINED.
 */
export async function approveHyperliquid({ connectWith, onStep = () => {}, eth = browserWallet(), held, confirmSwitch }) {
  onStep('Opening your wallet')
  const [address] = await eth.request({ method: 'eth_requestAccounts' })
  if (!address) throw new Error('The wallet did not share an account.')
  if (held && confirmSwitch && address.toLowerCase() !== held.toLowerCase()) {
    onStep('Confirm the account')
    if (!(await confirmSwitch(held, address))) {
      throw Object.assign(new Error('The account switch was cancelled.'), { code: SWITCH_DECLINED })
    }
  }
  const chainId = parseInt(await eth.request({ method: 'eth_chainId' }), 16)
  onStep('Preparing the API wallet')
  const minted = await api.mintHyperliquidAgent(address, chainId)
  return connectWith('hyperliquid', async () => {
    onStep('Sign the approval in your wallet')
    const signature = await eth.request({
      method: 'eth_signTypedData_v4',
      params: [address, JSON.stringify(forWallet(minted.typed_data))],
    })
    onStep('Approving on Hyperliquid')
    return api.approveHyperliquidAgent(signature)
  })
}

/** Replace the key the account holds, or make the first, with a new API wallet. */
export function connectHyperliquid(opts) {
  return oneTabAtATime(() => approveHyperliquid(opts))
}

/**
 * A failed connect, in words somebody can act on.
 *
 * Hyperliquid refuses every action on an address it has never seen funded,
 * and its own sentence for that does not say where the money goes.
 */
export function connectError(e) {
  if (e?.code === SWITCH_DECLINED) return ''
  if (e?.code === 4001 || /user rejected|denied/i.test(String(e?.message || ''))) {
    return 'The request was declined in the wallet.'
  }
  const msg = String(e?.message || e)
  if (/must deposit/i.test(msg)) {
    return 'Hyperliquid needs a deposit on this account before it can be connected. '
      + 'Deposit on app.hyperliquid.xyz, then try again.'
  }
  return msg
}

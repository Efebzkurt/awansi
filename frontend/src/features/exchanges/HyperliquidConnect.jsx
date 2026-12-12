import { useEffect, useRef, useState } from 'react'
import Button from '../../shared/ui/Button.jsx'
import TextField from '../../shared/ui/TextField.jsx'
import { DATE_LOCALE, shortAddress } from '../../shared/lib/format.js'
import { connectError, connectHyperliquid } from './connect.js'
import { inApp, openOutside } from '../../shared/lib/desktop.js'

/**
 * Connecting the API wallet this terminal trades with.
 *
 * A Hyperliquid account is a wallet. What this terminal trades with is an API
 * wallet: a second key the account's wallet approves, which can place and
 * cancel orders and can never move money out. Two ways to get one here:
 *
 * - With the browser's wallet (MetaMask, Rabby): the server makes the API
 *   wallet, the wallet signs its approval, and the key stays on this machine.
 * - By pasting one made on app.hyperliquid.xyz under More, API: the account's
 *   address and the API wallet's private key.
 *
 * `renew` is the exchanges dialog's Renew, the same approval replacing the
 * key held. `held` is the account that key trades: a wallet on another
 * account is asked about first, since renewing with it moves the terminal
 * onto that account.
 */
export default function HyperliquidConnect({ account, renew = false, held, onDone }) {
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  const [pasting, setPasting] = useState(false)
  const [address, setAddress] = useState('')
  const [key, setKey] = useState('')
  // The account switch being asked about, { from, to }, and how it is answered.
  const [switching, setSwitching] = useState(null)
  const answerRef = useRef(null)
  const busy = Boolean(step) || account.busy

  // Closed with the question open is a no, so the approval does not wait
  // forever holding the lock every tab takes to approve.
  useEffect(() => () => answerRef.current?.(false), [])

  const confirmSwitch = (from, to) => new Promise((resolve) => {
    answerRef.current = resolve
    setSwitching({ from, to })
  })
  const answer = (yes) => {
    answerRef.current?.(yes)
    answerRef.current = null
    setSwitching(null)
  }

  // In Awansi's window there is no wallet: it lives in the reader's browser,
  // so the terminal opens there, on this same address, to approve the API
  // wallet. Coming back to the window reads the connections again.
  const [outside, setOutside] = useState(false)
  const walletOutside = inApp() && !window.ethereum
  useEffect(() => {
    if (!outside) return undefined
    const again = () => account.refreshConnections?.()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [outside, account])

  const viaWallet = async () => {
    setError('')
    if (walletOutside) {
      try {
        await openOutside(`${location.origin}/`)
        setOutside(true)
      } catch (e) {
        setError(e.message)
      }
      return
    }
    try {
      await connectHyperliquid({ connectWith: account.connectWith, onStep: setStep, held, confirmSwitch })
      onDone?.()
    } catch (e) {
      setError(connectError(e))
    } finally {
      setStep('')
    }
  }

  const viaKey = async (e) => {
    e.preventDefault()
    const a = address.trim()
    const k = key.trim()
    if (!a || !k) return
    setError('')
    try {
      await account.connect({ venue: 'hyperliquid', api_key: a, api_secret: k })
      setAddress('')
      setKey('')
      onDone?.()
    } catch (err) {
      setError(connectError(err))
    }
  }

  return (
    <div className="form-stack">
      {!renew && (
        <dl className="fact-grid">
          <dt>Can</dt>
          <dd>Place and cancel orders</dd>
          <dt>Cannot</dt>
          <dd>Withdraw or move funds</dd>
        </dl>
      )}

      {pasting ? (
        <form className="form-stack" onSubmit={viaKey}>
          <p className="hint exch-intro">
            Make an API wallet on app.hyperliquid.xyz under More, API, then paste
            your account&apos;s address and the API wallet&apos;s private key. The key
            is stored encrypted on this machine.
          </p>
          <TextField
            className="exch-field"
            autoComplete="off"
            spellCheck={false}
            placeholder="0x... account address"
            aria-label="Account address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <TextField
            className="exch-field"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="0x... API wallet private key"
            aria-label="API wallet private key"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <Button block type="submit" className="exch-go" busy={account.busy} busyLabel="Checking"
            disabled={!address.trim() || !key.trim()}>
            Connect
          </Button>
        </form>
      ) : switching ? (
        <div className="form-stack" role="alertdialog" aria-label="Switch account">
          <p className="hint">
            Your wallet is on <strong>{shortAddress(switching.to)}</strong>, and this
            terminal trades <strong>{shortAddress(switching.from)}</strong>. Renewing
            moves the terminal onto {shortAddress(switching.to)}: its balance,
            positions and orders. To keep {shortAddress(switching.from)}, pick it in
            your wallet and renew again.
          </p>
          <div className="dlg-actions">
            <button type="button" className="dlg-btn" onClick={() => answer(false)}>Cancel</button>
            <button type="button" className="dlg-btn dlg-primary" onClick={() => answer(true)}>
              Switch to {shortAddress(switching.to)}
            </button>
          </div>
        </div>
      ) : (
        <Button block className="exch-go" busy={busy} busyLabel={step || 'Working'} onClick={viaWallet}>
          {renew ? 'Renew with Wallet' : 'Connect with Wallet'}
        </Button>
      )}

      {step && !switching && <p className="hint dim">{step}</p>}
      {outside && !pasting && (
        <p className="hint dim">
          Your wallet is in your browser, so Awansi has opened there. {renew ? 'Renew' : 'Connect'} from
          its account menu, then come back to this window.
        </p>
      )}
      {error && <p className="form-error">{error}</p>}

      <button type="button" className="link-btn" onClick={() => { setPasting((v) => !v); setError('') }}>
        {pasting ? 'Use a browser wallet instead' : 'Paste an API wallet key instead'}
      </button>
    </div>
  )
}

/** When an API wallet expires, and whether that is soon. */
export function expiry(ms, now = Date.now()) {
  if (!ms) return null
  const days = Math.floor((ms - now) / 86400000)
  // The product's locale, not the browser's. See DATE_LOCALE.
  const date = new Date(ms).toLocaleDateString(DATE_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })
  return { date, days, soon: days < 7, gone: ms <= now }
}

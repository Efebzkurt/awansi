import { useState } from 'react'
import Button from '../../shared/ui/Button.jsx'
import FactRow from '../../shared/ui/FactRow.jsx'
import TextField from '../../shared/ui/TextField.jsx'

/**
 * Propr's side of the Exchanges dialog: paste a key, or see the one held.
 *
 * Propr has one key and no secret. It is sent as both, because a stored
 * credential has both, and the server reads the key. The daemon reads the
 * account with it and relays it here; nothing about the account is read from
 * the browser. See internal/exchange/propr.
 *
 * Shown on a daemon with an account; one started with --auth=none leaves
 * Propr out of its list. Everything in features/propr goes when Propr does.
 */
export default function ProprPane({ account }) {
  const existing = account.connections.find((c) => c.venue === 'propr')
  const [key, setKey] = useState('')
  const [error, setError] = useState('')

  const run = async (fn) => {
    setError('')
    try {
      await fn()
    } catch (err) {
      setError(String(err.message || err))
    }
  }

  if (!existing) {
    const submit = (e) => {
      e.preventDefault()
      const k = key.trim()
      if (!k) return
      run(async () => {
        await account.connect({ venue: 'propr', api_key: k, api_secret: k })
        setKey('')
      })
    }
    return (
      <form className="form-stack" onSubmit={submit}>
        <h3 className="exch-sub">Connect Propr</h3>
        <p className="hint exch-intro">
          Paste the API key from Settings on app.propr.xyz. The terminal trades your
          active challenge with it; the key is stored encrypted on this machine.
        </p>
        <TextField
          className="exch-field"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="pk_live_..."
          aria-label="Propr API key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        {error && <p className="form-error">{error}</p>}
        <Button block type="submit" className="exch-go" busy={account.busy} busyLabel="Checking"
          disabled={!key.trim()}>
          Connect
        </Button>
      </form>
    )
  }

  return (
    <div className="exch-connected">
      <h3 className="exch-sub">API Key</h3>
      {/* The challenge traded, as the key's note names it. Which one is
          chosen in the balance menu, under Propr's row: see AccountPicker. */}
      <FactRow label="Account">
        <span>{existing.permissions?.note?.replace(/^Trading /, '') || 'Propr'}</span>
      </FactRow>
      <FactRow label="Key">
        <span>{`${'\u00b7'.repeat(4)}${existing.key_last4 || '????'}`}</span>
      </FactRow>
      <FactRow label="Status">
        <span className={existing.status === 'ok' ? 'exch-ok' : 'exch-bad'}>{existing.status}</span>
      </FactRow>
      {existing.note && <p className="hint dim">{existing.note}</p>}
      {error && <p className="form-error">{error}</p>}

      {/* A challenge that ends takes its account with it, and the next one has
          a new account. Checking again finds it. */}
      <Button block busy={account.busy} busyLabel="Checking" onClick={() => run(() => account.verify('propr'))}>
        Re-check This Key
      </Button>

      <div className="exch-section exch-danger">
        <h3 className="exch-sub">Remove Key</h3>
        <Button block className="cta-danger" disabled={account.busy}
          onClick={() => run(() => account.disconnect('propr'))}>
          Disconnect Propr
        </Button>
        <p className="hint dim">
          Disconnecting deletes the encrypted key from this machine. Regenerate it in
          Propr&apos;s Settings too if you no longer want it to work.
        </p>
      </div>
    </div>
  )
}

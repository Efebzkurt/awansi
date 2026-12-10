import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { emblemFor, nameOf, statusOf, DEFAULT_VENUE, HYPERLIQUID_APP } from '../../shared/lib/venues.js'
import { useEscape } from '../../shared/lib/dismiss.js'
import Button from '../../shared/ui/Button.jsx'
import Dialog from '../../shared/ui/Dialog.jsx'
import FactRow from '../../shared/ui/FactRow.jsx'
import HyperliquidConnect, { expiry } from './HyperliquidConnect.jsx'
import { shortAddress } from '../../shared/lib/format.js'
import ProprPane from '../propr/ProprPane.jsx'

/**
 * Connect and disconnect the Hyperliquid API wallet.
 *
 * Modelled on Indicators.jsx's dialog because that is the established modal
 * shape here: a Scrim over the terminal and .dlg on --panel, drawn in the
 * terminal's own materials like that dialog and the leverage one.
 *
 * Two panes. The exchange runs down the left, by mark rather than by name; the
 * right is where its key is connected, kept alive and removed. Money is moved
 * on the exchange's own app: this terminal never holds a key that can.
 */
export default function Exchanges({ account, open, initialVenue, onClose }) {
  const [venue, setVenue] = useState(initialVenue || DEFAULT_VENUE)
  const [error, setError] = useState('')
  // Whether the permission checklist is unfolded.
  const [showKeyDetails, setShowKeyDetails] = useState(false)

  useEffect(() => { if (initialVenue) setVenue(initialVenue) }, [initialVenue])

  // Unfolded when this key is not ok, folded when it is.
  //
  // A status that is not ok is a question, and the checklist is the answer to
  // it, so hiding it behind a press would be hiding the diagnosis behind the
  // symptom. On the status rather than on the connection list, so a refresh
  // that returns the same answer does not fold a panel somebody has just opened.
  const keyStatus = account.connections.find((c) => c.venue === venue)?.status
  useEffect(() => {
    setShowKeyDetails(Boolean(keyStatus) && keyStatus !== 'ok')
  }, [venue, keyStatus])

  useEscape(onClose, open)

  // Opening the panel is a question about the current state of things: whether
  // the key still works. It was last answered when the page loaded, which for a
  // tab open since this morning is not an answer at all.
  const { refreshConnections } = account
  useEffect(() => {
    if (!open) return
    refreshConnections()
  }, [open, refreshConnections])

  // Where the top edge sits. Centred on whatever the dialog measured when it
  // opened, then held there, so a pane of a different height moves the bottom
  // edge rather than the whole dialog jumping to recentre. 48 is the scrim's
  // two 24s. Measured again on a resize, where the old place may no longer fit.
  const dialogRef = useRef(null)
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const el = dialogRef.current
      if (!el) return
      setTop(Math.max(0, Math.round((window.innerHeight - 48 - el.offsetHeight) / 2)))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  if (!open) return null

  const existing = account.connections.find((c) => c.venue === venue)
  // An API wallet is shown by the account it trades and the day it stops
  // working rather than by a key.
  const keyExpiry = expiry(existing?.permissions?.expires_ms)

  const pick = (v) => {
    setVenue(v)
    setError('')
    if (account.connectedVenues?.includes(v)) account.setVenue(v)
  }

  // Ask the venue again about the key the server already holds. No key passes
  // through the browser here at all, which is the whole point of it being a
  // separate call.
  const recheck = async () => {
    setError('')
    try {
      await account.verify(venue)
    } catch (err) {
      setError(String(err.message || err))
    }
  }

  return (
    <Dialog
      ref={dialogRef}
      title="Exchanges"
      label="exchanges"
      onClose={onClose}
      className="exch-dialog"
      headClassName="exch-head"
      style={{ marginTop: top, maxHeight: `calc(100vh - 48px - ${top}px)` }}
    >
      <div className="exch-body">
        <nav className="exch-list" aria-label="exchange">
          {account.supported.map((v) => {
            const status = statusOf(v, account.connections, account.streams)
            const logo = emblemFor(v)
            return (
              <button
                key={v}
                className={`exch-item ${venue === v ? 'on' : ''}`}
                aria-pressed={venue === v}
                onClick={() => pick(v)}
              >
                {logo && <img className="exch-logo" src={logo} alt="" />}
                <span className="exch-name">{nameOf(v)}</span>
                <span className={`venue-dot ${status}`} />
              </button>
            )
          })}
        </nav>

        <div className="exch-pane">

      {venue === 'propr' ? <ProprPane account={account} /> : existing ? (
        <div className="exch-connected">
          <h3 className="exch-sub">API Wallet</h3>
          <FactRow label="Account">
            <span>{shortAddress(existing.permissions?.address) || `${'\u00b7'.repeat(4)}${existing.key_last4 || '????'}`}</span>
          </FactRow>
          {keyExpiry && (
            <FactRow label="Expires">
              <span className={keyExpiry.soon ? 'exch-bad' : ''}>
                {keyExpiry.date}
                {!keyExpiry.gone && keyExpiry.soon && `, in ${keyExpiry.days} day${keyExpiry.days === 1 ? '' : 's'}`}
              </span>
            </FactRow>
          )}
          <FactRow label="Status">
            <span className={existing.status === 'ok' ? 'exch-ok' : 'exch-bad'}>
              {existing.status}
            </span>
          </FactRow>
          {error && <p className="form-error">{error}</p>}

          {/* The permission checklist, folded away. What somebody opens this
              panel for is almost always which wallet is connected and whether
              it still works, and the rows above answer both. Shown by default
              only when something is wrong with the key, because that is when
              the ticks are the answer. */}
          <button
            className="link-btn"
            aria-expanded={showKeyDetails}
            onClick={() => setShowKeyDetails((v) => !v)}
          >
            {showKeyDetails ? 'Hide Key Details' : 'See Key Details'}
          </button>

          {showKeyDetails && (
            <div className="exch-details">
              {existing.note && <p className="hint dim">{existing.note}</p>}
              <Checklist perms={existing.permissions} />

              {/* The checklist was written when the key was approved, and an
                  API wallet does not stay as it was: it expires, or a newer
                  unnamed one replaces it. This asks again, with the key the
                  server already holds. */}
              <Button
                block
                busy={account.busy}
                busyLabel="Checking"
                onClick={recheck}
              >
                Re-check This Key
              </Button>
            </div>
          )}

          {/* An API wallet expires, and a newer unnamed one replaces it, so
              this is where the connection is kept alive: the same approval as
              connecting, replacing the key held here. */}
          <div className="exch-section">
            <h3 className="exch-sub">Renew</h3>
            <HyperliquidConnect account={account} renew held={existing?.permissions?.address} />
          </div>

          <div className="exch-section">
            <h3 className="exch-sub">Funds</h3>
            <p className="hint dim">
              Deposits, withdrawals and transfers are made on{' '}
              <a href={HYPERLIQUID_APP} target="_blank" rel="noreferrer">app.hyperliquid.xyz</a>,
              with your own wallet. The API wallet here cannot move money.
            </p>
          </div>

          {/* The way out, ruled off and last, because it is the one control
              here that cannot be undone from this screen. */}
          <div className="exch-section exch-danger">
            <h3 className="exch-sub">Remove Key</h3>
            <Button
              block
              className="cta-danger"
              disabled={account.busy}
              onClick={() => account.disconnect(venue)}
            >
              Disconnect {nameOf(venue)}
            </Button>
            <p className="hint dim">
              Disconnecting deletes the encrypted key from this machine. It does not
              revoke the API wallet at Hyperliquid, so do that there too.
            </p>
          </div>
        </div>
      ) : (
        <div className="form-stack">
          <h3 className="exch-sub">Connect {nameOf(venue)}</h3>
          <p className="hint exch-intro">
            Approve an API wallet for your Hyperliquid account. Hyperliquid only
            approves one for an account that holds funds, so deposit on{' '}
            <a href={HYPERLIQUID_APP} target="_blank" rel="noreferrer">app.hyperliquid.xyz</a> first.
          </p>
          <HyperliquidConnect account={account} />
        </div>
      )}
        </div>
      </div>
    </Dialog>
  )
}

/**
 * What the preflight found, as ticks and crosses.
 *
 * The checks are about the API wallet: that Hyperliquid lists it for this
 * account, which is what can_trade records, and that it is not the wallet's own
 * key, which is the one that could withdraw.
 */
function Checklist({ perms }) {
  if (!perms) return null
  const rows = [
    ['Reads your account', perms.can_read],
    ['Approved API wallet for this account', perms.can_trade],
    ['Cannot withdraw', !perms.can_withdraw],
  ]
  return (
    <ul className="exch-checks">
      {rows.map(([label, ok]) => (
        <li key={label} className={ok == null ? 'dim' : ok ? 'ok' : 'bad'}>
          <span className="exch-tick">{ok == null ? '-' : ok ? '\u2713' : '\u2715'}</span> {label}
        </li>
      ))}
      {perms.note && <li className="dim">{perms.note}</li>}
    </ul>
  )
}

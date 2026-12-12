import { useCallback, useRef, useState } from 'react'
import FactRow from '../../shared/ui/FactRow.jsx'
import { GlassButton } from '../../shared/ui/Glass.jsx'
import { go, linkTo, pageFor, PAGES, usePath } from '../../app/router.js'
import { inApp } from '../../shared/lib/desktop.js'
import Identicon from './Identicon.jsx'
import { moneyLinkFor, nameOf } from '../../shared/lib/venues.js'
import { useIsPhone } from '../../shared/lib/phone.js'
import { useEscape, useClickOutside } from '../../shared/lib/dismiss.js'
import { shortAddress } from '../../shared/lib/format.js'

/**
 * The terminal's account: which Hyperliquid account it trades, the exchange
 * it is on, the profile, and the way to the exchange's own app for moving
 * money.
 *
 * Shown by the account's address, the one name it has that means something on
 * a terminal nobody else uses: the same address the wallet and Hyperliquid's
 * app show. Deliberately small, a mark and a popover rather than a row of
 * chrome competing with the price.
 */
export default function Account({
  me, venue, connected, onConnect, tipFor,
  // The Hyperliquid account the key trades, or empty before one is connected.
  address = '',
  // More rows for the menu, handed the way to close it. The phone has no header
  // room for the watchlist, so it is a row in here; the desk passes nothing.
  extra,
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  // From the desk the profile opens in a tab of its own, so the charts stay
  // as they are. On the phone, on the profile itself, and in Awansi's own
  // window, which has no tabs, it is this one.
  const phone = useIsPhone()
  const page = pageFor(usePath())
  const newTab = !phone && page !== PAGES.profile && !inApp()

  // Close on an outside click or Escape. Both, because a popover that only
  // closes on its own button is one the mouse has to travel back to.
  const close = useCallback(() => setOpen(false), [])
  useClickOutside(wrap, close, open)
  useEscape(close, open)

  // A daemon started with --auth=none has no account to show.
  if (!me.authed) return null

  const label = address ? shortAddress(address) : 'Not connected'
  // The exchange's own app for the money, the one the terminal is on now.
  const money = moneyLinkFor(venue || me.venue)
  // The mark is drawn from the address, so it changes with the account; with
  // none yet, from the terminal's own id.
  const seed = address ? address.toLowerCase() : me.user?.id || 'account'

  return (
    <div className="acct" ref={wrap}>
      <button
        className={`acct-btn ${open ? 'on' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="Account"
        {...(tipFor?.(address ? label : 'Account') || {})}
      >
        <Identicon seed={seed} size={22} className="acct-face" />
      </button>

      {open && (
        <div className="acct-menu skin glass-panel" role="menu">
          <div className="acct-who">
            <Identicon seed={seed} size={34} className="acct-face acct-face-lg" />
            <div className="acct-id">
              {/* Pressing it opens the profile page, where the account is
                  looked at. A real link, so a middle click opens it beside the
                  terminal. The whole address is its title, for copying. */}
              <a
                className="acct-profile"
                href={linkTo(PAGES.profile)}
                title={address || undefined}
                // rel="opener": the profile tab closes itself on the way back,
                // see closeTab, and only a tab with its opener may.
                {...(newTab ? { target: '_blank', rel: 'opener' } : {})}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
                  setOpen(false)
                  if (newTab) return
                  e.preventDefault()
                  go(PAGES.profile)
                }}
              >
                <strong className="acct-handle">{label}</strong>
              </a>
              <span className="dim">{address ? 'Hyperliquid account' : 'Connect a wallet to trade'}</span>
            </div>
          </div>

          <FactRow label="Exchange">
            {/* Connected, this states which one, and pressing it opens the
                exchanges dialog: the API wallet and the connection. This row
                is the way there, since the header has no exchange button of
                its own. With a key that has stopped working, it is the way
                to renew it: "none" is a fact the reader can do nothing with
                from here. */}
            {connected ? (
              <button
                className="acct-connect acct-venue"
                onClick={() => { setOpen(false); onConnect?.() }}
              >
                {/* The exchange the terminal is on now. `me` is read
                    once, when the page opens, so me.venue is the one
                    selected then: after switching from Propr to
                    Hyperliquid this row went on saying Propr. */}
                {nameOf(venue || me.venue)}
              </button>
            ) : (
              <GlassButton
                size="sm"
                onClick={() => { setOpen(false); onConnect?.() }}
              >
                Connect
              </GlassButton>
            )}
          </FactRow>
          {extra?.(() => setOpen(false))}
          {/* Money is moved on the exchange's own app, with the account's
              wallet: the key held here cannot. Hyperliquid's on Hyperliquid,
              Propr's on Propr; it used to be Hyperliquid's on both. */}
          {money && (
            <a
              className="acct-connect acct-wide"
              href={money.href}
              target="_blank"
              rel="noreferrer"
              title={`Opens ${money.host}`}
              onClick={() => setOpen(false)}
            >
              {money.label}
            </a>
          )}
        </div>
      )}
    </div>
  )
}

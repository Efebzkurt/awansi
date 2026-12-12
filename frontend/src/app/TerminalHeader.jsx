// The strip across the top: who you are, what is connected, and what it is
// worth.
//
// Three groups, and they are grouped by what they answer rather than by where
// they sit. On the left, what this is and whether the server is there. In the
// middle, the market being charted and what it costs to hold. On the right, the
// account: its balance, its exchanges, and the way out.
//
// It was the first 130 lines of App.jsx's render. What it needs it is given;
// nothing in here reaches for state of its own, which is why it can be read
// without the terminal around it.

import Shortcuts from './Shortcuts.jsx'
import IconButton from '../shared/ui/IconButton.jsx'
import { Icon } from '../shared/ui/Icons.jsx'
import { usePageFullscreen } from './hooks/useFullscreen.js'
import Account from '../features/auth/Account.jsx'
import Balance from '../features/account/Balance.jsx'
import logo from '../assets/awansi-logo.png'
import AddWidget from './dock/AddWidget.jsx'
import WatchlistButton from './WatchlistButton.jsx'
import HeaderSize from './HeaderSize.jsx'
import { closeTab, href, openTab, PAGES } from './router.js'

export default function TerminalHeader({
  me,
  account, online, silentMs, worstStatus,
  activeSymbol, arm, staged,
  dock, onAddWidget, roomFor, canArrange = true, onArrangeLocked, setConnectVenue, setShowExchanges,
  tipFor,
  // Drawn under a venue's row in the balance menu, by venue. See Balance.
  balanceDetails,
  // 'terminal' or 'profile'. The header is the same strip on both; the one
  // thing that changes is the add-widget button, see below.
  view = 'terminal', onBack,
  // The watchlist's rows and handlers; it opens from a button here. See
  // WatchlistButton.
  watchProps,
  // The ticket's size line, while the ticket is hidden; null while it is on
  // the desk. See HeaderSize.
  sizeProps = null,
}) {
  return (
    <header className="bar head">
      <div className="hd-left">
        {/* The lockup as supplied, letterforms and all. The first version of this
            file set its name in near-black, which cannot be read on a ground this
            dark, so the header carried the mark and set the word in Inter instead.
            This one letters it in white and needs nothing doing to it. */}
        {/* A link to the desk, the way a product's mark is everywhere else: on
            the profile it is the other way back, beside the button that says
            so; on the desk itself it goes nowhere, being already there. A real
            link, so a middle click opens another terminal beside this one. */}
        <a
          className="hd-brand"
          href={href(PAGES.terminal)}
          onClick={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
            e.preventDefault()
            // The profile opens in a tab of its own; leaving it closes that
            // tab, back onto the desk that opened it.
            if (view === 'profile') closeTab(onBack)
            else onBack?.()
          }}
        >
          <img className="brand" src={logo} alt="Awansi" />
        </a>
        <Shortcuts />
        <PageFullscreen tipFor={tipFor} />
        {/* Whether the data behind everything on screen is arriving. It reads
            as a property of the terminal rather than a control over it, which
            is what the left-hand group is. */}
        <Status online={online} silentMs={silentMs} status={worstStatus} />
      </div>

      <div className="hd-mid">
        {/* Beside what the next click on the chart does, because that click
            sends this size. */}
        {sizeProps && view !== 'profile' && <HeaderSize {...sizeProps} tipFor={tipFor} />}
        {arm ? (
          <span className="arm-hint">
            {arm.mode === 'market' ? 'MARKET' : 'ENTRY'} armed on {activeSymbol}
            {arm.mode === 'market' && staged ? (
              /* A market order is arranged before it is sent, like every other
                 one: the keys stop being sides and start being send and
                 discard the moment there is a plan to do it to. */
              <>
                <em className="arm-staged">{staged.side === 'long' ? 'Long' : 'Short'} planned</em>
                <kbd>drag</kbd> the levels
                <kbd>{staged.side === 'long' ? 'W' : 'S'}</kbd> send it
                <kbd>Esc</kbd> discard
              </>
            ) : arm.mode === 'market' ? (
              <>
                <kbd>W</kbd> long
                <kbd>S</kbd> short
              </>
            ) : staged ? (
              /* The second half of the gesture. Named for what the click will
                 do rather than for the key that is down: the arm is the same,
                 and what changed is that there is now a plan to send. */
              <>
                <em className="arm-staged">{staged.side === 'long' ? 'Long' : 'Short'} planned</em>
                {/* Said here because nothing else says it. The two lines are
                    draggable and the arm survives letting go of the key, and
                    neither of those is visible from a chart with a plan on
                    it. */}
                <kbd>drag</kbd> the lines
                {/* Right click on either side: the first click chose long or
                    short, and the second one sends it. See planSendButton. */}
                <kbd>right click</kbd> send it
                <kbd>Esc</kbd> discard
              </>
            ) : (
              <>
                <kbd>left click</kbd> plan a long
                <kbd>right click</kbd> plan a short
              </>
            )}
          </span>
        ) : null}
      </div>

      {/* Everything that acts on the window rather than on the chart, gathered
          on the right. The left is the mark and nothing else: a control over
          there was one control on its own, a whole window away from the other
          four. */}
      <div className="hd-right">
        {/* First: what goes on the desk. Picking a widget puts it on the
            pointer, and the next click on the desk is where it lands. Ahead
            of the avatar, because it acts on the desk and everything after
            the avatar belongs to the account.

            On the profile there is no desk to add to, so nothing stands
            here: the mark at the left is the way back to it. */}
        {view !== 'profile' && (
          <AddWidget
            dock={dock}
            roomFor={roomFor}
            onPick={onAddWidget}
            locked={!canArrange}
            onLocked={onArrangeLocked}
          />
        )}
        {/* Then the account, and what it holds. The avatar leads the account's group because
            everything after it belongs to that account, and the exchange is
            reached through it: its menu's Exchange row opens the exchanges
            dialog. */}
        <Account
          me={me}
          venue={account.venue}
          connected={account.connectedVenues.length > 0}
          address={account.connections?.find((c) => c.venue === 'hyperliquid')?.permissions?.address}
          onConnect={() => { setConnectVenue(account.venue); setShowExchanges(true) }}
          /* The profile as a row of its own, as the phone's menu has it,
             rather than only behind a press on the handle; on the profile
             page, the way back. */
          extra={(close) => (view === 'profile' ? (
            <button type="button" className="acct-connect acct-wide" onClick={() => { close(); closeTab(onBack) }}>
              Back to Trading
            </button>
          ) : (
            <button type="button" className="acct-connect acct-wide" onClick={() => { close(); openTab(PAGES.profile) }}>
              Profile
            </button>
          ))}
          tipFor={tipFor}
        />
        <Balance
          balances={account.balances}
          total={account.total}
          apart={account.apart}
          under={balanceDetails}
          venue={account.venue}
          streams={account.streams}
          stale={account.stale}
          /* How many exchanges are actually connected, so an empty balance
             map can tell "nothing to read" from "not read yet". */
          connected={account.connectedVenues.length}
          onRefresh={account.refreshBalances}
          /* A wallet in the menu is also the way to its exchange, the same
             switch the exchanges dialog makes. */
          onSelect={account.setVenue}
          tipFor={tipFor}
        />
        {/* Last, at the far right: the watchlist, opened over the desk under
            its button. Not on the profile, which has no chart to pick for. */}
        {view !== 'profile' && watchProps && (
          <WatchlistButton watchProps={watchProps} tipFor={tipFor} />
        )}
      </div>
    </header>
  )
}

// The longest quiet worth putting a number on.
//
// A socket that has never taken a frame reports its age as a sentinel, an
// enormous number meaning "no idea", and the corner of the terminal read
// "stale 4611686018427388s", which says nothing at all and looks like a fault
// in the thing whose job is to report faults. Anything past a day here is that
// sentinel, or something equally not a measurement.
const AGE_LIMIT_MS = 24 * 60 * 60 * 1000

// Whether the terminal is being fed, in three words.
//
// Two different failures, said differently, because the fixes are different: a
// server that is not there is ours, and a venue feed that has gone quiet is the
// exchange's. "stale 12s" names how long it has been quiet, because a number
// somebody can watch climb is the difference between a glitch and an outage.
//
// A quiet feed is asked about before a disconnected one, but only while it can
// say how quiet: a socket that has not connected is not a feed that has gone
// quiet, it is one that has not started, and the honest word for that is the
// one the terminal already uses while it waits.
//
// Nothing at all while the feed is live. The header is read for trouble, and a
// green word that is there every second the terminal works is one more thing to
// look past; it only appears when there is something to say.
export function Status({ online, silentMs, status }) {
  let label = 'Connecting'
  let cls = 'connecting'
  const age = Number(status?.age_ms) || 0
  const measured = age > 0 && age <= AGE_LIMIT_MS
  const quiet = Number(silentMs) || 0
  if (!online) {
    label = 'Server Down'
    cls = 'down'
  } else if (quiet > 0) {
    // Our own socket has gone quiet, which outranks anything it last said
    // about a venue: every field on this screen is being drawn from the last
    // frame that arrived, and that frame is now this old.
    //
    // This case did not exist. A socket that dies without closing, a killed
    // server, a sleeping laptop, a network that moved, left `online` true
    // and `status` frozen at whatever it said last, which was usually
    // "connected". The terminal then sat there saying Live over a price that
    // had stopped moving. It is the one thing a trading screen may never do,
    // and it is why the browser now measures the silence itself.
    label = `Stale ${Math.round(quiet / 1000)}s`
    cls = 'stale'
  } else if (status?.stale && measured) {
    label = `Stale ${Math.round(age / 1000)}s`
    cls = 'stale'
  } else if (status?.connected) {
    return null
  }
  return (
    <span className={`status ${cls}`}>
      <i className="dot" />
      {label}
    </span>
  )
}

// The whole terminal on the screen and back, the button for F11. Beside the
// keyboard button, the other control at the top left that is about the
// terminal rather than the market. Not drawn where the browser will not do it.
function PageFullscreen({ tipFor }) {
  const page = usePageFullscreen()
  if (!page.can) return null
  return (
    <IconButton
      on={page.on}
      toggle
      onClick={page.toggle}
      label={page.on ? 'Leave full screen' : 'Full screen'}
      tip={page.on ? 'Exit full screen' : 'Full screen'}
      tipFor={tipFor}
      icon={<Icon id={page.on ? 'unfull' : 'full'} size={14} stroke={2} />}
    />
  )
}

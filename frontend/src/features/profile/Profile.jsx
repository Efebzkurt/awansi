import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { go, href, PAGES } from '../../app/router.js'
import { fetchPortfolio } from '../../shared/api/portfolio.js'
import { fmt } from '../../shared/lib/format.js'
import { venueWorth } from '../../shared/lib/money.js'
import { emblemFor, nameOf, HYPERLIQUID_APP } from '../../shared/lib/venues.js'
import ChallengeRules from '../propr/Challenge.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'
import { useHistory } from '../account/useHistory.js'
import { HistorySection } from '../account/Blotter.jsx'
import { PositionHistorySkeleton } from '../account/blotter/PositionHistory.jsx'
import { Trend, signedUsd, toneOf } from './amounts.jsx'
import TimeChart, { useFullScreen } from './TimeChart.jsx'
import PnlCalendar from './PnlCalendar.jsx'
import Recap from './Recap.jsx'
import { WINDOWS, pnlSince, periodChange, availableToTrade } from './portfolio.js'
import { addDays } from './calendar.js'
import Segmented from '../../shared/ui/Segmented.jsx'

// How often an open profile asks again what the account has made. Hyperliquid
// updates these series a few times an hour; more often would be asking for a
// line that has not moved.
const REFRESH_MS = 60_000

/**
 * The account, looked at rather than traded from.
 *
 * A view of the terminal rather than a page beside it: the header above it is
 * the terminal's own, so the balance, the account menu and the money buttons
 * are where they always are, and the live connection behind them keeps
 * running. See App.jsx, which draws this in place of the desk.
 *
 * Two cards across the top, then the positions. On the left what the account
 * holds now, with the day's change under it and the way to move money at its
 * foot. On the right what trading has made over a chosen period, from the
 * exchange's own reckoning: Hyperliquid's portfolio, or for Propr its own
 * trades and balance, so the figure matches the exchange's page.
 *
 * With more than one exchange connected, a row above the cards picks which
 * one the whole page is about.
 * Under both, the same position history the blotter has: one row per
 * position taken back to flat, which says what each trade made in a way a
 * list of single fills does not.
 *
 * The account changes on every tick of the live feed, several times a
 * second. Only the balance card reads it; the profit card and everything
 * under the cards are memo parts that take no account, so a tick draws one
 * card again rather than the calendar, its recap and the history with it.
 *
 * `loading` is true while the server has not yet said who is signed in. `me`
 * is anonymous until it does, and read as signed out the page said "Sign in to
 * see your profile." for as long as the question took.
 */
export default function Profile({ me, loading = false, account, challenge, tipFor }) {
  const [port, setPort] = useState(null)
  const [portError, setPortError] = useState('')
  // The exchange the page is about. Each exchange is an account of its own,
  // Propr's money the firm's and Hyperliquid's yours, so the page shows one at
  // a time rather than a sum nobody holds. Starts on the one the terminal is
  // pointed at.
  const venues = account.connectedVenues || []
  const [picked, setPicked] = useState('')
  const venue = venues.includes(picked) ? picked
    : venues.includes(account.venue) ? account.venue
    : venues[0] || ''

  useEffect(() => {
    if (!me.authed) return undefined
    let alive = true
    // Another exchange's figures are not this one's, even for a moment.
    setPort(null)
    setPortError('')
    const read = () => fetchPortfolio(venue)
      .then((p) => { if (alive) { setPort(p || {}); setPortError('') } })
      .catch((e) => { if (alive) setPortError(String(e?.message || e)) })
    read()
    const t = setInterval(read, REFRESH_MS)
    return () => { alive = false; clearInterval(t) }
  }, [me.authed, venue])

  if (loading && !me.authed) return <ProfileSkeleton />

  if (!me.authed) {
    return (
      <main className="prof">
        <section className="prof-card prof-out">
          <p>This terminal was started without an account, so there is no profile to show.</p>
          <a
            className="line-btn prof-link"
            href={href(PAGES.terminal)}
            onClick={(e) => { e.preventDefault(); go(PAGES.terminal) }}
          >
            Back to Trading
          </a>
        </section>
      </main>
    )
  }

  return (
    <main className="prof">
      {venues.length > 1 && (
        <Segmented
          className="prof-venues"
          label="Exchange"
          value={venue}
          onChange={setPicked}
          options={venues.map((v) => ({
            id: v,
            name: nameOf(v),
            label: (
              <>
                {emblemFor(v) && <img className="prof-venue-logo" src={emblemFor(v)} alt="" />}
                {nameOf(v)}
              </>
            ),
          }))}
        />
      )}
      <div className="prof-top">
        <BalanceCard
          account={account}
          venue={venues.length > 1 ? venue : ''}
          cashVenue={venue}
          challenge={venue === 'propr' ? challenge : null}
          port={port}
          portError={portError}
        />
        <PnlCard port={port} portError={portError} />
      </div>
      <History me={me} port={port} venue={venue || 'all'} tipFor={tipFor} />
    </main>
  )
}

// Thirty-five days, five weeks, the shape most months take on the calendar.
const SKEL_DAYS = Array.from({ length: 35 }, (_, i) => i)

/**
 * The page while it is still asking who is signed in: the same cards under
 * the same titles, with bars where the figures will be, so the page fills in
 * where it stands rather than being replaced.
 */
function ProfileSkeleton() {
  return (
    <main className="prof" role="status" aria-busy="true" aria-label="Reading your profile">
      <div className="prof-top">
        <section className="prof-card prof-port">
          <header className="prof-card-head"><h2 className="prof-h">Total Balance</h2></header>
          <span className="skel prof-skel-bal" />
          <span className="skel prof-skel-line" />
          <span className="skel prof-skel-line prof-skel-avail" />
          <div className="prof-actions">
            <span className="skel prof-skel-btn" />
            <span className="skel prof-skel-btn" />
          </div>
        </section>
        <section className="prof-card prof-pnl">
          <header className="prof-card-head">
            <h2 className="prof-h">Profit/Loss</h2>
            <span className="skel prof-skel-ranges" />
          </header>
          <div className="prof-pnl-body">
            <span className="skel prof-skel-bal prof-skel-pnl" />
            <span className="skel prof-skel-chart" />
          </div>
        </section>
      </div>
      <section className="prof-card prof-cal">
        <header className="prof-card-head">
          <h2 className="prof-h">Calendar</h2>
          <span className="skel prof-skel-ranges" />
        </header>
        <span className="skel prof-skel-calbar" />
        <div className="cal-grid">
          {SKEL_DAYS.map((d) => <span key={d} className="skel prof-skel-day" />)}
        </div>
      </section>
      <section className="prof-card prof-recap">
        <header className="prof-card-head"><h2 className="prof-h">Recap</h2></header>
        <span className="skel prof-skel-calbar" />
      </section>
      <section className="prof-card prof-history">
        <h2 className="prof-h">Position History</h2>
        <div className="ord-list hist-list prof-skel-list">
          <PositionHistorySkeleton />
        </div>
      </section>
    </main>
  )
}

/**
 * What the account holds now, with the day's change under it and the way to
 * move money at its foot, which is Hyperliquid's own app. The one part of the profile that reads the live
 * account, so the one part a tick of it draws again; see Profile.
 */
function BalanceCard({ account, venue, cashVenue, challenge, port, portError }) {
  const connected = account.connectedVenues.length > 0
  // With more than one exchange, the one picked; with one, everything, which
  // is the same account.
  const own = venue ? account.balances?.[venue] : null
  const worth = own ? venueWorth(own) : account.total
  const available = availableToTrade(own ? { [venue]: own } : account.balances)
  // Money moves in and out of Hyperliquid here. Propr's is the firm's. Asked
  // of the exchange on the page, which `venue` leaves out when there is only
  // one: a desk on Propr alone was offered Hyperliquid's deposit.
  const cash = !cashVenue || cashVenue === 'hyperliquid'
  const day = port ? periodChange(port.day) : null
  return (
    <section className="prof-card prof-port" aria-labelledby="prof-port-h">
      <header className="prof-card-head">
        <h2 id="prof-port-h" className="prof-h">Balance</h2>
      </header>

      <div className="prof-bal num">{connected ? `$${fmt(worth, 2)}` : '$0.00'}</div>
      {/* Nothing at all when the day's change could not be read. While it is on
          its way, a blank line, so the card does not jump when it lands. */}
      {(day || !portError) && (
        <p className="prof-sub">
          {day ? (
            <>
              <span className={toneOf(day.change)}>
                {signedUsd(day.change)}
                {day.pct != null && ` (${day.pct > 0 ? '+' : ''}${fmt(day.pct, 2)}%)`}
              </span>
              <span className="dim"> past 24 hours</span>
            </>
          ) : '\u00a0'}
        </p>
      )}

      <div className="prof-avail">
        <span className="dim">Available to trade:</span>
        <strong className="num">{available == null ? '-' : `$${fmt(available, 2)}`}</strong>
      </div>

      {challenge && <ChallengeRules figures={challenge} className="prof-chal" />}

      {cash && <div className="prof-actions">
        <a className="prof-cash prof-deposit" href={HYPERLIQUID_APP} target="_blank" rel="noreferrer">
          <Icon id="deposit" size={20} />
          Deposit
        </a>
        <a className="prof-cash prof-withdraw" href={HYPERLIQUID_APP} target="_blank" rel="noreferrer">
          <Icon id="withdraw" size={20} />
          Withdraw
        </a>
      </div>}
    </section>
  )
}

// The moment a reading on the chart was taken, beside the figure it gives.
const STAMP = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * What trading has made over a chosen period, from the exchange's own
 * reckoning, so the figure matches its page. Kept from the live
 * account's ticks: it changes when the period does or the series is read
 * again, once a minute.
 *
 * The chart has its axes, dollars up the right and the time along the foot,
 * and pointing at it puts the figure at that moment in the headline, with
 * when it was, in place of the period's total. The button beside the period
 * puts the card on the whole screen.
 */
const PnlCard = memo(function PnlCard({ port, portError }) {
  const card = useRef(null)
  const [win, setWin] = useState('week')
  const [pointed, setRead] = useState(null)
  const [full, toggleFull] = useFullScreen(card)
  const chosen = WINDOWS.find((w) => w.id === win) || WINDOWS[1]
  const pnl = useMemo(() => (port ? pnlSince(port[win]) : null), [port, win])
  const pnlPct = port ? periodChange(port[win]).pct : null
  // A reading off the line on show; one left from another period is not.
  const read = pointed && pnl?.line.includes(pointed) ? pointed : null
  const figure = read ? read[1] : pnl?.change
  return (
    <section className={`prof-card prof-pnl ${full ? 'full' : ''}`} ref={card} aria-labelledby="prof-pnl-h">
      <header className="prof-card-head">
        <h2 id="prof-pnl-h" className="prof-h">Profit/Loss</h2>
        <div className="prof-pnl-tools">
          <Segmented options={WINDOWS} value={win} onChange={setWin} label="Period" />
          <button
            type="button"
            className="chart-full"
            aria-label={full ? 'Leave full screen' : 'Full screen'}
            title={full ? 'Leave full screen' : 'Full screen'}
            onClick={toggleFull}
          >
            <Icon id={full ? 'unfull' : 'full'} size={16} />
          </button>
        </div>
      </header>

      {/* One height for every state: reading, failed, empty and drawn. The
          row of cards takes this card's height, so a spinner smaller than
          the chart it stood in for made the whole page grow when the chart
          arrived, and the bottom somebody had already scrolled to moved. */}
      <div className="prof-pnl-body">
        {portError && !port ? (
          <p className="pnl-empty prof-error">{portError}</p>
        ) : !pnl ? (
          <div className="pnl-empty" role="status" aria-label="Reading your profit history"><span className="spin" /></div>
        ) : (
          <>
            <div className="prof-pnl-figure" aria-live="polite">
              <span className="num"><Trend v={figure} />{signedUsd(figure)}</span>
              <span className="dim"> {read ? STAMP.format(read[0]) : chosen.since}</span>
            </div>
            {/* The same move as a share of what the account held when the
                period began, or its first deposit when it began empty. Held
                in place while a reading is shown, which has no share of its
                own, so the chart under it does not move. */}
            <p className={`prof-sub ${read || pnlPct == null ? 'hold' : ''}`}>
              <span className={toneOf(pnl.change)}>{pnlPct == null ? '-' : `${pnlPct > 0 ? '+' : ''}${fmt(pnlPct, 2)}%`}</span>
            </p>
            {pnl.line.length < 2
              ? <div className="pnl-empty dim">No trading in this period yet.</div>
              : <TimeChart line={pnl.line} zero onRead={setRead} label="Profit and loss over the period" />}
          </>
        )}
      </div>
    </section>
  )
})

/**
 * The calendar, with its recap, and under it the same position history the
 * blotter has: one row per position taken back to flat, which says what each
 * trade made in a way a list of single fills does not. The heaviest part of
 * the page, and none of it reads the live account, so a tick of it never
 * draws this again.
 */
const History = memo(function History({ me, port, venue, tipFor }) {
  const [range, setRange] = useState('1m')
  const [market, setMarket] = useState('')
  // The day picked on the calendar, local midnight, or null. While one is
  // picked the position history shows the positions closed that day alone, in
  // place of its range.
  const [pickedDay, setPickedDay] = useState(null)

  const positions = useHistory('positions', {
    venue,
    range,
    fixed: pickedDay ? { from: pickedDay.getTime(), to: addDays(pickedDay, 1).getTime() - 1 } : null,
    symbol: market,
    active: me.authed,
  })

  return (
    <>
      <PnlCalendar port={port} selected={pickedDay} onSelect={setPickedDay} />
      {/* On a month of its own, not the calendar's period or its picked day. */}
      <Recap port={port} />

      <section className="prof-card prof-history" aria-labelledby="prof-history">
        <h2 id="prof-history" className="prof-h">Position History</h2>
        <HistorySection
          hist={positions}
          what="positions"
          range={pickedDay ? '' : range}
          onRange={(r) => { setPickedDay(null); setRange(r) }}
          market={market}
          onMarket={setMarket}
          venue={venue}
          tipFor={tipFor}
        />
      </section>
    </>
  )
})

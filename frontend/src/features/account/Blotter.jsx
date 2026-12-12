import { useEffect, useState } from 'react'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import Tabs from '../../shared/ui/Tabs.jsx'
import EmptyState from '../../shared/ui/EmptyState.jsx'
import SharePosition, { openCard } from './SharePosition.jsx'
import PositionMargin from './PositionMargin.jsx'
import { useNow, protectionByMarket, limitClosesByMarket, isEntry, restingAt } from './blotter/helpers.js'
import { PositionRow } from './blotter/PositionRow.jsx'
import { OrderRow } from './blotter/OrderRow.jsx'
import { LevelEditor } from './blotter/LevelEditor.jsx'
import { useHistory } from './useHistory.js'
import { PositionHistoryCols, PositionHistoryRow, PositionHistorySkeleton } from './blotter/PositionHistory.jsx'
import {
  OrderHistoryCols, OrderHistoryRow, TradeHistoryCols, TradeHistoryRow, RangePicker, Notices,
  HistorySkeleton, ListSkeleton, RangeDates, MarketFilter,
} from './blotter/History.jsx'

/** The positions tab's label line, shared with its loading shape. */
function PositionCols() {
  return (
    <div className="ord-row pos-row ord-cols micro dim">
      <span>Market</span>
      <span>Side</span>
      <span>Size</span>
      <span>Entry</span>
      <span>Mark</span>
      <span>Liq</span>
      <span>Funding</span>
      <span>Margin</span>
      <span>PnL</span>
      <span>TP / SL</span>
      {/* The two buttons under this label are the two ways of doing one
          thing, and neither word says which thing on its own: "market"
          is a kind of order everywhere else in this terminal, including
          the ticket that opens positions. The column head is where the
          verb goes, it is the only place it can be said once for every
          row instead of twice on each. */}
      <span>Close</span>
    </div>
  )
}

/** The open orders tab's label line, shared with its loading shape. */
function OpenOrderCols() {
  return (
    <div className="ord-row ord-cols micro dim">
      <span>Market</span>
      <span>Side</span>
      <span>Type</span>
      <span>Price</span>
      <span>Amount</span>
      <span>Avg</span>
      <span>TP / SL</span>
      <span>Placed</span>
      <span />
    </div>
  )
}

// One bar per column of each live tab, as a share of the track. See
// ListSkeleton in blotter/History.jsx.
const SKEL_POSITIONS = [0.75, 0.6, 0.6, 0.6, 0.6, 0.55, 0.6, 0.55, 0.6, 0.5, 0.7]
const SKEL_ORDERS = [0.75, 0.6, 0.7, 0.6, 0.55, 0.55, 0.5, 0.6, 0]

// How long an ordinary read runs before its skeleton is drawn. Most answers
// come back well inside this, and a skeleton drawn for the few dozen
// milliseconds before "No trades in this range." is a blink of rows that were
// never there.
const SKELETON_DELAY_MS = 300

/** Whether `on` has held for `ms` without a break. */
function useHeld(on, ms) {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!on) { setHeld(false); return undefined }
    const t = setTimeout(() => setHeld(true), ms)
    return () => clearTimeout(t)
  }, [on, ms])
  return on && held
}

/**
 * One history tab: what it can vouch for, then the rows.
 *
 * "None in this range" is only said when the server says the range was read in
 * full. Before that the honest sentence is that it is still being read, and a
 * failure is said as a failure.
 */
function HistoryList({ hist, what, venue, onVenue, tipFor, assetsFor }) {
  // A closed position being made into a picture. Held here and drawn outside
  // the list, which clips its own overflow.
  const [sharing, setSharing] = useState(null)
  const orders = what === 'orders'
  const positions = what === 'positions'
  const complete = !!hist.covered
  // Still being read: nothing is on file yet, or a first read is under way.
  const archiving = (hist.notices || []).some((n) => n.code === 'reading')
  const reading = !hist.error && hist.rows.length === 0 &&
    (!hist.loaded || (hist.loading && !complete) || archiving)
  // The server saying it is still reading the archive is a long wait, and gets
  // the skeleton straight away. Anything else waits to see if it is quick, and
  // draws nothing until then.
  const slow = useHeld(reading && !archiving, SKELETON_DELAY_MS)
  let body
  if (reading && !archiving && !slow) {
    body = null
  } else if (reading) {
    body = positions ? <PositionHistorySkeleton /> : <HistorySkeleton what={what} />
  } else if (hist.rows.length === 0) {
    body = (
      <EmptyState mark="order">
        {hist.error ? hist.error : complete ? (positions ? 'No positions were closed in this range.' : `No ${what} in this range.`) : ''}
      </EmptyState>
    )
  } else if (positions) {
    body = [
      <PositionHistoryCols key="cols" />,
      ...hist.rows.map((p) => (
        <PositionHistoryRow key={`${p.venue || venue}:${p.symbol}:${p.id}`} p={p} venue={venue} tipFor={tipFor} assetsFor={assetsFor} onShare={setSharing} />
      )),
    ]
  } else {
    body = [
      orders ? <OrderHistoryCols key="cols" /> : <TradeHistoryCols key="cols" />,
      ...hist.rows.map((r) => (orders ? (
        <OrderHistoryRow key={`${r.kind}:${r.symbol}:${r.id}`} o={r} venue={venue} onVenue={onVenue} tipFor={tipFor} assetsFor={assetsFor} />
      ) : (
        <TradeHistoryRow key={`${r.symbol}:${r.id}`} t={r} venue={venue} onVenue={onVenue} tipFor={tipFor} assetsFor={assetsFor} />
      ))),
    ]
  }
  return (
    <>
      <div className="ord-list hist-list">
        <Notices notices={hist.notices} what={what} />
        {hist.error && hist.rows.length > 0 && <p className="hist-error">{hist.error}</p>}
        {body}
        {hist.next && (
          <button className="hist-more" type="button" onClick={hist.more} disabled={hist.loadingMore}>
            {hist.loadingMore ? 'Loading' : 'Load more'}
          </button>
        )}
      </div>
      {sharing && <SharePosition card={sharing} onClose={() => setSharing(null)} />}
    </>
  )
}

/**
 * A history, whole: the period, the dates it covers and the market filter,
 * then the list. The blotter's history tabs draw this, and so does the
 * profile's position history, so a history reads the same in both places and
 * a change to one is a change to both.
 *
 * The range sits under whatever names the history rather than beside it. In
 * the blotter it belongs to the tab that is open, not to the strip of tabs,
 * and on the strip it read as a fifth control of the same kind.
 *
 * The reading itself (`hist`, from useHistory) and the range and market stay
 * with the caller: the blotter keeps one range and one market for both of its
 * tabs, so somebody comparing orders with trades is looking at the same days.
 */
export function HistorySection({ hist, what, range, onRange, market, onMarket, venue, onVenue, tipFor, assetsFor }) {
  return (
    <>
      <div className="hist-head">
        <RangePicker value={range} onChange={onRange} />
        <RangeDates covered={hist.covered} span={hist.span} onPick={onRange} />
        <MarketFilter value={market} symbols={hist.symbols} onChange={onMarket} />
      </div>
      <HistoryList hist={hist} what={what} venue={venue} onVenue={onVenue} tipFor={tipFor} assetsFor={assetsFor} />
    </>
  )
}

/**
 * The blotter: what is resting, and what is on.
 *
 * `dpFor` answers how many decimals a market prices in, because BTC and a coin
 * trading at $0.6 cannot share a column format and rounding both to the same
 * place makes one of them a lie.
 */
export default function Blotter({
  orders, positions, venue, onVenue, dpFor, fundingFor, onCancel, onClosePosition,
  onProtect, onProtectPosition, onHoverOrder, onFocusPosition, focus, reading = false, busy,
  // Moving the margin behind an isolated position, and the two facts the
  // dialog needs to answer the only question worth asking there: what the
  // account has free in that market's margin asset, and the market's leverage
  // ladder, which is what says where the liquidation would end up. Either may
  // be absent, and the dialog draws less rather than guessing.
  onAdjustMargin, freeFor, tiersFor, strictFor,
  // Which build is answering. Drawn in this panel's bottom right corner, which
  // is the terminal's: nothing is under it and nothing covers it.
  build = '',
  // The private stream's recent fills, only as a signal: a new one is the
  // moment a history tab on screen is out of date.
  fills = [],
  // The coin and stablecoin of a market, for labelling the history's figures.
  assetsFor,
}) {
  // Positions, on the tab that is read first and now landed on first too.
  // What is at risk this second is the question somebody opens a terminal with;
  // what is waiting to fill is the one they ask next.
  const [tab, setTab] = useState('positions')
  const [tip, tipFor] = useTips()
  // The clock the funding countdowns read, ticking only while they are on
  // screen: the orders tab has no countdown on it.
  const now = useNow(tab === 'positions')
  // The order or position whose bracket is being arranged.
  const [editing, setEditing] = useState(null)
  // The position being turned into a card, and the return to put on it.
  const [sharing, setSharing] = useState(null)
  // The isolated position whose margin is being changed.
  const [margining, setMargining] = useState(null)
  // The history tabs' range, one for both: somebody comparing the orders of
  // last week with the trades they became wants the same week on each.
  const [range, setRange] = useState('1w')
  // And one market filter for both, for the same reason. Empty is every market.
  const [market, setMarket] = useState('')

  // Every exchange, not the charted one.
  //
  // This used to filter to the selected venue, which meant switching the chart
  // emptied the panel of orders still resting elsewhere, counts included.
  // Nothing was lost: the daemon holds a private stream for every connected
  // exchange at once (see session_account.go, "Every venue, not just the
  // selected one"), and the browser keeps them all. The panel simply stopped
  // drawing three quarters of what it is for.
  //
  // It also disagreed with the header directly above it, which sums equity
  // across every venue. Two panels on one screen, two different scopes, and
  // nothing on either saying so.
  //
  // The venue mark on each row is what makes one list workable, and it is the
  // one thing a single-exchange terminal has no need to draw.
  const orderRows = Object.values(orders || {})
    .filter((o) => o.status === 'open' || o.status === 'partial')
    // Newest first. The order you are thinking about is nearly always the one
    // you just placed, whichever exchange it went to.
    .sort((a, b) => (b.at_ms || 0) - (a.at_ms || 0))

  // Oldest first, by when the position was opened.
  //
  // Not by `at_ms`, which on some venues is the time of the last update and so
  // moves with the mark, ordering by that reshuffles the list while it is
  // being read, and jumps the row that was just pressed, because acting on a
  // position is what makes the venue send a frame about it. `opened_ms` is
  // fixed when the position first appears and carried forward from there.
  //
  // Oldest at the top rather than newest: this list is read as a set of things
  // you are already in, and the one you have held longest is the one whose
  // place on the screen you have learned. A new position appearing at the top
  // would move all of them down.
  const posRows = (positions || [])
    .filter((p) => p.qty > 0)
    .sort((a, b) => (a.opened_ms || a.at_ms || 0) - (b.opened_ms || b.at_ms || 0))

  const showing = tab === 'positions' ? posRows : orderRows

  // A fill, or an order leaving the live list, is when history has news.
  const pulse = `${fills[0]?.venue_trade_id || ''}:${fills.length}:${orderRows.length}`
  // History covers every connected exchange, as the positions and open orders
  // do; each row carries its own venue. Nothing is asked with no venue at all,
  // which is a page with no account to read.
  const histVenue = venue ? 'all' : ''
  const orderHist = useHistory('orders', { venue: histVenue, range, symbol: market, active: tab === 'order-history', pulse })
  const tradeHist = useHistory('trades', { venue: histVenue, range, symbol: market, active: tab === 'trade-history', pulse })
  // Except the closed positions, which are the selected exchange's alone: the
  // record of how the account being traded has done, read beside it, and a
  // list mixing in another exchange's trades says nothing about this one.
  const positionHist = useHistory('positions', { venue: venue || '', range, symbol: market, active: tab === 'position-history', pulse })
  const hist = tab === 'order-history' ? orderHist
    : tab === 'trade-history' ? tradeHist
    : tab === 'position-history' ? positionHist
    : null
  const protection = protectionByMarket(orderRows)
  const limitCloses = limitClosesByMarket(orderRows)

  // Markets that already have a position on them.
  //
  // The legs a venue rests do not name the order they belong to, so where a
  // position and a resting entry share a market there is no way to tell whose
  // stop is whose, and the answer that matters is the position's, because it
  // is the one with money on it. An entry waiting underneath is then genuinely
  // unprotected, and this says so. The other way round would show a stop on a
  // row that does not have one, which is the more dangerous of the two ways to
  // be wrong. chartPosition resolves the same ambiguity the same way.
  const held = new Set(posRows.map((p) => `${p.venue}:${p.symbol}`))

  // What is actually protecting one order, from wherever the venue keeps it.
  //
  // A target, a stop or an exit gets only what is on the order itself, those
  // orders are the protection, and lending them the market's legs made every
  // one of them display its own level twice, once as its price and once as a
  // bracket it does not have.
  // What is protecting a position, from wherever the venue keeps it.
  //
  // The same two shapes the orders tab reconciles, read the other way round:
  // levels the venue holds on the position itself, and levels resting as
  // orders on the market the position is on. The position's own fields
  // win where it has them, because those are the venue's answer about this
  // position rather than an inference from what is resting near it.
  const posLevelsFor = (p) => {
    if (p.tp > 0 || p.sl > 0) return { tp: p.tp > 0 ? p.tp : 0, sl: p.sl > 0 ? p.sl : 0 }
    return protection.get(`${p.venue}:${p.symbol}`) || { tp: 0, sl: 0 }
  }

  const levelsFor = (o) => {

    const inline = { tp: o.tp > 0 ? o.tp : 0, sl: o.sl > 0 ? o.sl : 0 }
    const key = `${o.venue}:${o.symbol}`
    if (!isEntry(o) || held.has(key)) return inline
    const legs = protection.get(key) || { tp: 0, sl: 0 }
    return { tp: inline.tp || legs.tp, sl: inline.sl || legs.sl }
  }

  // Two things wear the same editor, and what is saved decides which call is
  // made: a resting order's bracket travels with the order, and a position's
  // protection is its own pair of orders on the market. `target` is set only
  // when a position opened it.
  const saveLevels = (o, levels) => {
    const pos = editing?.target
    setEditing(null)
    if (pos) onProtectPosition?.(pos, levels)
    else onProtect?.(o, levels)
  }

  return (
    <section className="orders-panel">
      {/* The count sits on the tab rather than in the corner: it is the thing
          you would switch tabs to find out, so putting it there answers the
          question without the trip. */}
      {/* Positions first, orders second, and the panel opens on the first of
          them. What is at risk right now is read more often than what is
          waiting to happen: an order that has not filled costs nothing while it
          rests, and a position moves with every tick. */}
      {/* The record of what already happened comes after what is on and what
          is waiting. No counts on those three: a count of a range is a figure
          about the picker, not about the account.

          Positions taken back to flat come first of them, the way the live
          tabs put positions before orders: what each trade made is what is
          looked for, and the orders and fills behind it after. See
          blotter/PositionHistory.jsx. */}
      <Tabs
        className="ord-head"
        label="Positions and orders"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'positions', label: <>Positions <span className="ord-count dim">- {posRows.length}</span></> },
          { id: 'orders', label: <>Open Orders <span className="ord-count dim">- {orderRows.length}</span></> },
          { id: 'position-history', label: 'Position History' },
          { id: 'order-history', label: 'Order History' },
          { id: 'trade-history', label: 'Trade History' },
        ]}
      />
      {/* The build, in the bottom right corner of the terminal.
          This panel is the bottom of the window and runs its whole width, so its
          own corner is the window's. Placed against the panel rather than fixed
          to the viewport: fixed put it on top of whatever the corner belonged
          to, and it belongs to nothing here. */}
      {build && <span className="build-tag">{build}</span>}
      {/* The list knows when one of its rows is the one on the chart, so the
          others can step back. Marked here rather than on each row: it is a
          state of the list, and the rows that are not it do not otherwise
          differ from how they always look. */}
      {hist ? (
        <HistorySection
          hist={hist}
          what={tab === 'order-history' ? 'orders' : tab === 'position-history' ? 'positions' : 'trades'}
          range={range}
          onRange={setRange}
          market={market}
          onMarket={setMarket}
          venue={venue}
          onVenue={onVenue}
          tipFor={tipFor}
          assetsFor={assetsFor}
        />
      ) : (
      <div className={`ord-list ${focus && tab === 'positions' ? 'lone-on' : ''}`}>
        {/* The answer, and nothing after it. The gestures that open a position
            are on the ticket and in the shortcut list, and repeating them here
            put a paragraph of instruction in the one place somebody looks to
            check a fact, which is read once and then in the way every time
            after. */}
        {showing.length === 0 && reading ? (
          /* Nobody has been asked yet, so the list is drawn as the shape it
             will be rather than as a sentence in an empty panel. */
          tab === 'positions' ? (
            <ListSkeleton label="Reading your positions" header={<PositionCols />}
              rowClass="pos-row" widths={SKEL_POSITIONS} />
          ) : (
            <ListSkeleton label="Reading your orders" header={<OpenOrderCols />}
              rowClass="" widths={SKEL_ORDERS} />
          )
        ) : showing.length === 0 ? (
          /* "You have none" is a claim about the account, and it is only
             true once an exchange has answered. Before that, a page just
             loaded, a key still attaching, the truthful sentence is that
             nobody has been asked yet. The balance beside it made the same
             mistake and showed a confident $0 until the first frame landed. */
          <EmptyState mark={tab === 'positions' ? 'position' : 'order'}>
            {tab === 'positions' ? 'You have no open positions.' : 'You have no open orders.'}
          </EmptyState>
        ) : tab === 'positions' ? [(
          /* Four prices side by side are four unlabelled numbers, and which is
             which decides whether the position is up and how far it is from
             being taken away. */
          <PositionCols key="cols" />
        ), ...posRows.map((p) => (
          <PositionRow
            key={`${p.venue || venue}:${p.symbol}`}
            p={p}
            dp={dpFor(p.symbol)}
            levels={posLevelsFor(p)}
            limitCloses={limitCloses.get(`${p.venue || venue}:${p.symbol}`) || 0}
            funding={fundingFor?.(p.venue, p.symbol)}
            now={now}
            onVenue={onVenue}
            onShare={(pos) => setSharing(openCard(pos, dpFor(pos.symbol)))}
            onFocus={onFocusPosition}
            focused={focus?.venue === p.venue && focus?.symbol === p.symbol}
            /* The editor is the orders tab's, and it reads an order: a side, a
               price to measure the levels against, and a symbol to name them
               in. A position has all three under different names, so it is
               lent them, the mark is the price a level on a live position is
               judged from, the entry standing in where the venue has sent no
               mark yet. `target` is what actually gets protected. */
            onProtect={(pos, rect) => setEditing({
              rect,
              target: pos,
              order: { ...pos, price: pos.entry },
              // What the dialog measures with: the price this was opened at,
              // the price the venue holds it at now, and how much of it there
              // is. A position carries all three under its own names.
              basis: pos.entry,
              mark: pos.mark,
              qty: pos.qty,
              ...posLevelsFor(pos),
            })}
            onClose={(p, how, share) => onClosePosition?.(p, how, share)}
            onMargin={setMargining}
            busy={busy}
            tipFor={tipFor}
          />
        ))] : [(
          /* The orders tab had no label line, on the reasoning that a kind, a
             price and a size cannot be mistaken for one another. Two of those
             columns are numbers now, the price and the fraction filled, and
             a panel where one tab labels its columns and the other does not
             looks like one of them was forgotten. */
          <OpenOrderCols key="cols" />
        ), ...orderRows.map((o) => (
          <OrderRow
            key={`${o.venue}:${o.venue_order_id || o.coid}`}
            o={o}
            dp={dpFor(o.symbol)}
            levels={levelsFor(o)}
            onVenue={onVenue}
            canProtect={isEntry(o)}
            /* An order that has not filled has no mark to speak of and no
               position yet: what it will be opened at is the price it is
               resting at, and its size is the size it was placed in. */
            onEdit={(order, rect) => setEditing({
              order,
              rect,
              basis: restingAt(order),
              qty: order.qty,
              ...levelsFor(order),
            })}
            onCancel={onCancel}
            onHover={onHoverOrder}
            busy={busy}
            tipFor={tipFor}
          />
        ))]}
      </div>
      )}

      {/* Outside the scrolling list, because the list clips its own overflow and
          the editor is taller than a row. Keyed on the order so switching from
          one row to another rebuilds the fields rather than leaving the last
          order's levels in them. */}
      {editing && (
        <LevelEditor
          key={`${editing.order.venue}:${editing.order.symbol}:${editing.order.venue_order_id || editing.order.coid || 'position'}`}
          at={editing}
          order={editing.order}
          dp={dpFor(editing.order.symbol)}
          onSave={saveLevels}
          onClose={() => setEditing(null)}
          busy={busy}
        />
      )}

      {sharing && (
        <SharePosition
          card={sharing}
          onClose={() => setSharing(null)}
        />
      )}

      {/* The margin behind one isolated position. Keyed on the market for the
          editor's reason: opening it from a second row rebuilds the box rather
          than leaving the first market's figure in it. */}
      {margining && (
        <PositionMargin
          key={`${margining.venue}:${margining.symbol}`}
          position={margining}
          dp={dpFor(margining.symbol)}
          free={freeFor?.(margining.venue, margining.symbol)}
          tiers={tiersFor?.(margining.venue, margining.symbol)}
          strict={!!strictFor?.(margining.venue, margining.symbol)}
          onSend={(amount) => onAdjustMargin?.(margining, amount)}
          onClose={() => setMargining(null)}
        />
      )}

      {/* Under the rows, where the money is. One line, in the quietest type
          on the panel: what is on the screen is a picture of the exchange's
          own record, and the exchange is what to check. */}
      <p className="ord-fine">
        Positions and orders are held at the exchange under your keys. Data here
        can be delayed or wrong. Check your exchange before you rely on it.
      </p>

      <Tip tip={tip} />

    </section>
  )
}

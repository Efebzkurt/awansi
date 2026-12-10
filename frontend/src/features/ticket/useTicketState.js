// What the ticket holds between gestures, and how the chart reads it.
//
// A plan (staged), a hand on a line the exchange already has (draft), levels
// added from the chart and not sent (added), and which resting order a chart
// is working on (orderFocus). The readers at the bottom turn those, and the
// account, into the position one pane draws. See useTicket.js.

import { useCallback, useRef, useState } from 'react'
import { mkey } from '../market/keys.js'
import { planEntry, withoutAdded } from './levels.js'
import { estimateEntry, orderLiquidation } from './liquidation.js'
import { atLiveMark } from './position.js'
import { quoteOf } from '../../shared/lib/symbol.js'
import {
  positionAt, positionsFor, chartPosition, restingEntriesFor, restingEntryFor,
} from '../account/select.js'

// `live` answers the charted market as it is now: its price, its quote and
// every market's funding record, see activeMarket in features/market/active.js.
// Read when a reader below is called rather than handed in as values, so these
// readers are not rebuilt on every frame of the market, and whoever calls them
// on a frame gets that frame's figures.
//
// Called `market` in here, not `live`: positionOn has a `live` of its own, the
// position as drawn, and a getter by that name above it would be read before
// that declaration and throw.
export function useTicketState({
  account, activeSymbol, live: market, instBySym, leverage,
}) {
// A plan: an order arranged on the chart and not sent. The parts of a trade
// worth taking are the levels and the size, and until now they were chosen
// after the position existed. Arranging them first is the difference between
// planning a trade and adjusting one you are already in.
//
// One at a time, and never remembered: this is a hand on a chart, not a
// record of anything. Escape drops it, and so does arming again.
const [staged, setStaged] = useState(null)

// Whether an entry is at the exchange right now, waiting to be answered.
//
// Only the arm effect below reads it, and only to not tear the plan down while
// the question is out. A boolean rather than a count because staged is one
// plan: sending it is what clears it, so there is never a second one in flight
// behind the first.
const [sending, setSending] = useState(false)
// The same fact a keystroke can read. Escape fires from a listener that was
// registered once, so a boolean captured in its closure would be the one that
// was true when the page loaded.
const sendingRef = useRef(false)

// The way out of a plan, wherever the plan came from.
//
// Escape used to reach this only through the arm: disarming set arm to null and
// the effect below cleared the plan when it did. A plan arranged from the
// right-click menu arms nothing, so arm was already null, setting it to null
// again changed no state, nothing re-rendered, the effect never ran, and the
// lines stayed on the chart with no way off them but sending them.
//
// Not while one is at the exchange. The lines belong to the round trip then,
// and Escape cannot recall an order that has already gone.
//
// Reports whether there was a plan to throw away, so Escape can tell a press
// that did something from one that did not: on a full screen chart the first
// is the plan going, and only the second leaves full screen.
const stagedRef = useRef(staged)
stagedRef.current = staged
const discardPlan = useCallback(() => {
  if (sendingRef.current) return false
  const had = stagedRef.current != null
  setStaged(null)
  return had
}, [])

// Levels being dragged right now, before they are sent.

//
// Keyed by `${venue}:${symbol}`, and deliberately short-lived: a drag writes
// here on every mousemove, letting go sends the order, and the exchange's own
// answer replaces it. Nothing in here survives a reload, because nothing in
// here is a claim about an account, it is a hand on a line.
const [draft, setDraft] = useState({})

const draftFor = useCallback((venue, symbol) => draft[mkey(venue, symbol)] || null, [draft])

// Targets and stops added from the chart and not sent yet, per market.
//
// A position or a resting order with no protection draws no levels, see
// positionOn. Adding one from the line's gear or its menu puts a proposal here:
// drawn dashed and labelled "not sent", dragged without sending anything, and
// sent from its own menu. Kept with the side and the order it was added to, so
// it cannot land on a different position that later opens on the same market.
const [added, setAdded] = useState({})

const unadd = useCallback((venue, symbol, which) => {
  setAdded((prev) => {
    const key = mkey(venue, symbol)
    const cur = prev[key]
    if (!cur) return prev
    const next = withoutAdded(cur, which)
    const out = { ...prev }
    if (next) out[key] = next
    else delete out[key]
    return out
  })
}, [])

const setDraftFor = useCallback((venue, symbol, next) => {
  setDraft((prev) => {
    const key = mkey(venue, symbol)
    const cur = prev[key] || null
    const val = typeof next === 'function' ? next(cur) : next
    if (val === cur) return prev
    const out = { ...prev }
    if (val) out[key] = val
    else delete out[key]
    return out
  })
}, [])

// The position one pane draws.
//
// Assembled from what the exchange said, the position, and the protective
// orders resting against it, with one exception, marked as such: a level being
// dragged, drawn dashed and labelled "not sent" until the venue has it, because
// the only thing worse than no stop is a line that looks like one.
/**
 * Which resting order is being worked on, per market.
 *
 * Only one order on a chart can carry the three lines: dragging a stop has to
 * move the stop on some particular order, and three orders drawn in full would
 * be nine rules across the candles. So the rest are marked on the axis, and
 * this says which one is the exception.
 *
 * Keyed by market rather than held as a single id, because a window can show
 * four charts and each has its own answer. No entry is not an error, it means
 * nobody has chosen, and newest-first decides, which is what it always did.
 */
const [orderFocus, setOrderFocus] = useState({})

const focusOrder = useCallback((venue, symbol, id) => {
  setOrderFocus((cur) => (cur[mkey(venue, symbol)] === id
    ? cur
    : { ...cur, [mkey(venue, symbol)]: id }))
}, [])

const focusedOrder = useCallback(
  (venue, symbol) => orderFocus[mkey(venue, symbol)] || '',
  [orderFocus],
)

// The resting orders the chart marks on its axis: every entry waiting on this
// market except the one already drawn in full.
//
// Which one that is depends on whether a position is open. With one, the
// lines belong to the position and every resting order is marked; without
// one, the order in focus is promoted to the lines and the others are marked
// around it, newest first until a stub is clicked.
const restingOnChart = useCallback((venue, symbol) => {
  const all = restingEntriesFor(account.orders, venue, symbol)
  if (all.length < 1) return all
  const drawn = positionAt(account.positions, venue, symbol)
    ? null
    : restingEntryFor(account.orders, venue, symbol, focusedOrder(venue, symbol))
  if (!drawn) return all
  // By identity rather than by place in the list. This dropped all[0] on the
  // assumption that the promoted order is always the newest, which stops being
  // true the moment the reader can say otherwise, and the order in focus
  // would then be drawn twice, once in full and once as a stub beside itself.
  const id = drawn.venue_order_id || drawn.coid || ''
  return all.filter((o) => (o.venue_order_id || o.coid || '') !== id)
}, [account.orders, account.positions, focusedOrder])

/**
 * Where an order the venue is not yet holding a position for would be
 * liquidated, or 0 where there is no honest estimate.
 *
 * One answer for the three places that ask: the ticket, a plan on the chart,
 * and an order resting at the venue. The estimate itself is orderLiquidation,
 * which is where what it does and refuses to do is written down; this is the
 * account wired into it.
 *
 * The ladder, the margin types and the balance are the selected venue's, so any
 * other venue gets nothing rather than another exchange's figures.
 */
const liqEstimate = useCallback((venue, symbol, side, qty, entry, lev) => {
  if (!venue || venue !== account.venue) return 0
  return orderLiquidation({
    symbol,
    side,
    qty,
    entry,
    leverage: lev,
    mode: account.marginTypes?.[symbol],
    balance: account.balances?.[venue] || null,
    positions: positionsFor(account.positions, venue),
    tiersFor: (s) => account.levTiers?.[s],
    markFor: (s) => market().fundingBySym?.[mkey(venue, s)],
    quoteFor: (s) => instBySym[s]?.quote || quoteOf(s),
  })
}, [account.venue, account.levTiers, account.marginTypes, account.positions, account.balances,
    instBySym, market])

/**
 * The staged order, in the shape the chart draws a position in.
 *
 * Marked pending, because that is what it is to every reader of this: lines
 * on the chart that no exchange is holding. `staged` distinguishes it from a
 * resting order, which is also pending and is at the venue, the difference
 * decides whether dragging a level sends anything.
 */
const stagedOn = useCallback((venue, symbol) => {
  if (!staged || staged.venue !== venue || staged.symbol !== symbol) return null
  const charted = symbol === activeSymbol ? market() : null
  // A market plan is drawn at the live price until it is sent. See planEntry.
  const entry = planEntry(staged, charted ? charted.price : 0)
  const qty = entry > 0 ? staged.notional / entry : 0

  // What this order will merge into, when it is not opening the position but
  // adding to one.
  //
  // Passed as what is held rather than as a finished number so the chart can
  // blend it against wherever the hand currently has the entry. The projection
  // is a function of the order's price, and an entry being dragged is a
  // projection that should move with it.
  //
  // Only on the same side. An order against an open position reduces it, and a
  // reduction does not move the entry at all: the exchange keeps the price it
  // averaged and takes size off. Blending there would invent a move that the
  // venue is not going to make.
  const open = positionAt(account.positions, venue, symbol)
  const adding = open && (open.side === 'buy' ? 'long' : 'short') === staged.side
  // The price the estimate is worked at: a limit's own, and for a market plan
  // the assumed fill past the book. See estimateEntry.
  const inst = instBySym[symbol]
  const fillAt = (price) => estimateEntry({
    mode: staged.mode, side: staged.side, price,
    quote: charted ? charted.quote : null,
    precision: inst?.price_precision || inst?.price_dp,
  })
  return {
    side: staged.side, entry, qty,
    tp: staged.tp, sl: staged.sl, tpSet: false, slSet: false,
    // Where this plan would be liquidated once it fills, at the leverage the
    // ticket is set to, and the same asked at the entry and size an entry drag
    // has in hand. See paint.js.
    liq: liqEstimate(venue, symbol, staged.side, qty, fillAt(entry), leverage),
    liqAt: (at, q) => liqEstimate(venue, symbol, staged.side, q, fillAt(at), leverage),
    liqEst: true,
    leverage, upnl: 0, margin: 0,
    addsTo: adding ? { qty: Math.abs(open.qty), entry: open.entry } : null,
    // What the chart should call it. A planned market order drawn as "LIMIT"
    // is the label claiming the one thing that is not true about it: it will
    // not wait at that price, it will go at whatever the market is.
    kind: staged.mode === 'market' ? 'market' : undefined,
    pending: true, staged: true, venue, symbol,
  }
}, [staged, leverage, account.positions, liqEstimate, activeSymbol, market, instBySym])

const positionOn = useCallback((venue, symbol) => {

  const found = chartPosition(account.positions, account.orders, venue, symbol,
                              null, focusedOrder(venue, symbol))
  if (!found) return null
  // A filled position's pnl carried forward to the venue's newest mark, the
  // same figure the blotter row under it shows. See atLiveMark.
  const held = found.pending ? null : positionAt(account.positions, venue, symbol)
  const marked = held ? atLiveMark(held, market().fundingBySym?.[mkey(venue, symbol)]) : null
  // A resting order has no liquidation price of its own until it fills, so it
  // gets the estimate, at the leverage the venue holds for the market. A
  // position keeps the venue's figure.
  const live = found.pending
    ? {
      ...found,
      liq: liqEstimate(venue, symbol, found.side, found.qty, found.entry,
                       account.leverages?.[symbol]),
      liqAt: (at, q) => liqEstimate(venue, symbol, found.side, q, at, account.leverages?.[symbol]),
      liqEst: true,
    }
    : { ...found, mark: marked?.mark || found.mark, upnl: marked?.upnl || 0 }

  // Only the levels the venue is holding, and the ones somebody added from the
  // chart. A position or a resting order with no target or stop used to be
  // offered a pair nobody asked for, ATR-scaled and labelled "not sent", and
  // two "not sent" labels beside a position that had just filled read as the
  // order itself not having gone. Nothing held and nothing added is drawn as
  // nothing. A plan still gets its proposal, see stageOrder, because those
  // levels are sent with it.
  //
  // An added level only lands on what it was added to: the same side, and for a
  // resting order the same order.
  const extra = added[mkey(venue, symbol)]
  const mine = extra && extra.side === live.side && (extra.orderID || '') === (live.orderID || '')
  const shown = mine
    ? {
      ...live,
      ...(!live.tpSet && extra.tp > 0 ? { tp: extra.tp, tpAdded: true } : {}),
      ...(!live.slSet && extra.sl > 0 ? { sl: extra.sl, slAdded: true } : {}),
    }
    : live

  const drafted = draftFor(venue, symbol)
  if (drafted && drafted.entry === shown.entry && drafted.side === shown.side) {
    return { ...shown, ...drafted }
  }
  return shown
}, [account.positions, account.orders, account.leverages, added, draftFor, focusedOrder, liqEstimate,
    market])

  return {
    staged, setStaged, sending, setSending, sendingRef, discardPlan,
    draftFor, setDraftFor, setAdded, unadd, focusOrder,
    restingOnChart, liqEstimate, stagedOn, positionOn,
  }
}

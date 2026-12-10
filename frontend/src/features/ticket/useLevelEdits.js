// Everything a hand does to the lines of a trade: arranging a plan, moving
// and dropping its levels, resizing it, and the same gestures on an order or a
// position the exchange is already holding. See useTicket.js.

import { useCallback, useState } from 'react'
import { mkey } from '../market/keys.js'
import { exitFor, proposeLevels } from './position.js'
import {
  addedGoing, entryCrosses, levelAt, levelsSending, proposeAdded, stagedLevels, withAdded,
  wrongSide,
} from './levels.js'
import { positionAt, chartPosition, protectionFor } from '../account/select.js'

export function useLevelEdits({
  account, activeSymbol, live, sizeUsd,
  setStaged, setDraftFor, setAdded, unadd, stagedOn, positionOn,
}) {
// Closing is per symbol rather than per "the active one", because a pane can be
// right-clicked without being the pane the ticket points at, and a close that
// flattened a different market than the one under the pointer is the worst kind of
// bug this file could have.
// `venue` defaults to the charted one, which is what every gesture aimed at
// the chart means. The blotter passes the row's own instead: it lists every
// exchange now, and a close button that always acted on the selected venue
// would answer "nothing to close" for a position on another venue, or, where
// the same symbol was open on both, close the wrong one.
const flattenSymbol = useCallback((symbol, atVenue, how = "market", share = 1) => {
  const venue = atVenue || account.venue
  const pos = chartPosition(account.positions, account.orders, venue, symbol)
  if (!pos) {
    // Nothing open and nothing resting. Said rather than ignored: this used
    // to return in silence, which on a live position that the browser simply
    // did not know about looked exactly like a close that had worked.
    account.notice(`Nothing to close on ${symbol}`)
    return
  }
  // A resting order is cancelled, not closed. There is nothing to flatten,
  // it never traded, and closing at market would open the opposite side.
  if (pos.pending) {
    if (!pos.orderID) {
      account.notice('That order has no exchange id yet; wait for it to be acknowledged')
      return
    }
    account.cancel(pos.orderID, venue, symbol)
    return
  }
  account.closePosition(venue, symbol, how, share).catch(() => {
    // Already reported as a toast with the venue's own words.
  })
}, [account])



/**
 * A level was let go of. Send it.
 *
 * The draft is kept until the exchange answers, so the line stays where it
 * was dropped rather than snapping back for the length of a round trip and
 * then jumping forward again. It is cleared on success, what the exchange
 * reports is the record from then on, and on failure, which puts the line
 * back where the venue still has it.
 */
/**
 * Size a resting order from what one of its levels is worth.
 *
 * The chart says "SL 76,900 -20.00 USDT"; typing 40 over that 20 asks for a
 * trade that loses forty at the same stop, which at an unchanged distance is
 * twice the size. So the arithmetic is the definition rather than a rule:
 *
 *     qty = money / |entry - level|
 *
 * The level does not move and the entry does not move. Only the size does,
 * which is the one thing on a resting order that can be changed without
 * changing what the trade is.
 *
 * Amended rather than replaced. The order keeps its id and its bracket, and
 * there is never a moment with nothing on the book, which a cancel and a
 * new order cannot promise, least of all in the minute somebody is adjusting
 * risk because the market is moving.
 */
const resizeToRisk = useCallback((symbol, which, money) => {
  const pos = positionOn(account.venue, symbol)
  if (!pos?.pending) return
  if (!pos.orderID) {
    account.notice('That order has no exchange id yet; wait for it to be acknowledged')
    return
  }
  const level = which === 'sl' ? pos.sl : pos.tp
  const gap = Math.abs(pos.entry - level)
  if (!(gap > 0)) {
    account.notice('That level is at the entry, so there is no distance to size against')
    return
  }
  account.amendOrder(pos.orderID, account.venue, symbol, { qty: money / gap })
    .catch(() => {
      // Already said, in the venue's own words.
    })
}, [account, positionOn])


/**
 * What the armed click does now: arrange first, send second.
 *
 * The first click stages. The second click on the same side sends what is
 * staged; a click on the other side restages on that side, because changing
 * your mind about direction is a thing that happens with the mouse already
 * over the price.
 */
const stageOrder = useCallback((side, mode, at) => {
  // The charted market as it is at this click. See activeMarket.
  const { price: activePrice, series: activeSeries } = live()
  const price = isFinite(at) ? at : activePrice
  if (!isFinite(price) || price <= 0) return
  // An order against the open position is an exit, see fire: no target or stop
  // of its own, and never bigger than the position.
  const open = positionAt(account.positions, account.venue, activeSymbol)
  const asked = Number(sizeUsd) || 0
  const exit = exitFor(open, side, asked, price)
  // An add starts from the position's own levels. See stagedLevels.
  const proposed = stagedLevels({
    exit: Boolean(exit),
    held: open ? protectionFor(account.orders, account.venue, activeSymbol) : null,
    propose: activeSeries ? () => proposeLevels(activeSeries, side, price) : null,
  })
  // The ticket's size to begin with, in quote currency. It is what the reader
  // last chose, and starting from anything else would be this terminal picking
  // a size for them. An exit with no size typed takes the whole position.
  setStaged({
    venue: account.venue, symbol: activeSymbol, side, mode,
    entry: price, tp: proposed.tp, sl: proposed.sl,
    notional: exit ? exit.qty * price : asked,
    // Staged as a close, so only ever sent as one. See exitLost.
    exit: Boolean(exit),
  })
}, [account.venue, account.positions, account.orders, activeSymbol, live, sizeUsd, setStaged])

/**
 * Retyping what a staged level is worth, which sets the size.
 *
 * The same arithmetic as resizing a resting order: at a fixed stop, the money
 * risked and the size are the same number twice. Here it decides the size
 * before anything is sent, which is the order the decision is actually made
 * in, how much am I willing to lose, therefore how big is this.
 */
/**
 * Set what the order is worth, directly.
 *
 * The other two ways to size an order are indirect, the ticket's own field
 * before anything is planned, and retyping what a level is worth afterwards,
 * and both leave the amount itself untypeable on the chart. This is the third:
 * the entry line carries the size, so the entry line takes a new one.
 *
 * In the quote currency, like the ticket, because that is the number somebody
 * holds in their head. The quantity follows from it and the entry price.
 */
/**
 * Take one level off and leave everything else alone.
 *
 * Neither a target nor a stop is compulsory. A position held without a target
 * is somebody who means to hold it; an entry with no stop is a decision this
 * terminal can disagree with and must not overrule. Until this, the only way
 * off a level was the gesture that took both of them off at once.
 *
 * On a plan it is local, because the plan is local. On an order the venue is
 * holding it is the same protect call every other level change makes, with
 * this one zeroed and the other one sent back unchanged, zero means "no such
 * level", and passing the survivor is what stops the request reading as
 * "remove both".
 */
const dropLevel = useCallback((symbol, which) => {
  const venue = account.venue
  if (stagedOn(venue, symbol)) {
    setStaged((cur) => (cur ? { ...cur, [which]: 0 } : cur))
    return
  }

  const pos = positionOn(venue, symbol)
  if (!pos) return
  // Added from the chart and never sent: forgotten, nothing asked of anybody.
  if (pos[`${which}Added`]) {
    unadd(venue, symbol, which)
    return
  }
  const keep = which === 'tp'
    ? { tp: 0, sl: pos.slSet ? pos.sl : 0 }
    : { tp: pos.tpSet ? pos.tp : 0, sl: 0 }

  // A level that was never at the exchange is a drawing, and drawings come off
  // without asking anybody.
  const wasSet = which === 'tp' ? pos.tpSet : pos.slSet
  if (!wasSet) {
    setDraftFor(venue, symbol, { ...pos, [which]: 0 })
    return
  }

  const sent = pos.pending
    ? account.protectOrder(pos.orderID, venue, symbol, keep)
    : account.protect(venue, symbol, keep)
  Promise.resolve(sent).catch(() => {})
}, [account, positionOn, stagedOn, setDraftFor, unadd, setStaged])

/**
 * Put the entry somewhere else.
 *
 * On a plan that is the plan changing its mind, which is free. On an order the
 * venue is holding it is an amendment: the same call that moves a level, on
 * the price this time, so the order keeps its id and the bracket hanging off
 * it stays attached, cancel and replace would lose both and leave a window
 * with nothing resting.
 *
 * The levels do not move with it. They were arranged against the chart rather
 * than against the entry, and dragging an entry through them would be this
 * terminal deciding that a target is a distance rather than a price. What does
 * change is what the trade is worth, which the levels' own figures say.
 */
const moveEntry = useCallback((symbol, price) => {
  if (!(price > 0)) return
  const venue = account.venue
  const plan = stagedOn(venue, symbol)

  // Let go of past its stop or its target, the entry goes back to where it was
  // and says why. This is the only place it is refused: the chart lets it
  // follow the hand anywhere while it is carried. See entryCrosses.
  const crossed = entryCrosses(plan || positionOn(venue, symbol), price)
  if (crossed) {
    account.notice(crossed)
    return
  }

  if (plan) {
    setStaged((cur) => (cur ? { ...cur, entry: price } : cur))
    return
  }

  const pos = positionOn(venue, symbol)
  if (!pos?.pending) return
  if (!pos.orderID) {
    account.notice('That order has no exchange id yet; wait for it to be acknowledged')
    return
  }
  // A level dropped a moment ago may still be in flight, and its draft is
  // held against the entry it was made at, see the guard in positionOn. The
  // amendment below moves that entry out from under it, so the draft would be
  // dropped on the next render and the level would jump back to whatever the
  // venue still has for the rest of its own round trip. Carried across
  // instead: the entry moved, the level did not.
  //
  // The entry itself needs no draft. amendOrder writes the new price straight
  // into the orders map before it awaits anything, and the chart draws the
  // entry out of that map.
  setDraftFor(venue, symbol, (cur) => (cur ? { ...cur, entry: price } : cur))

  // The field the level lives in, which is not the same field on both kinds of
  // resting order. A limit rests at a price; a stop entry has no price at all,
  // it is a trigger that fires a market order, and the server reads the two
  // separately. Sending a price for a stop set the price of an order that has
  // none and left the trigger where it was: the line moved on the chart,
  // because the chart draws what was sent, and the order never moved at the
  // exchange. It read as working, which is the worst way for it to fail.
  const change = pos.kind === 'stop' ? { trigger_price: price } : { price }

  account.amendOrder(pos.orderID, venue, symbol, change)
    .catch(() => {
      // Already said, in the venue's own words.
    })
}, [account, positionOn, stagedOn, setDraftFor, setStaged])

/**
 * Cancel the resting order the chart has hold of.
 *
 * The cross on the entry line, and Delete on it. What it is at the exchange is
 * a cancellation: nothing traded, nothing is left of the order, and what it was
 * going to open never existed, so it is not a close and it reaches no trade
 * log.
 *
 * Only for an order. On a filled position the same cross still means what it
 * meant, which is taking the protection off; there is no gesture here that
 * closes a position by accident.
 */
const cancelEntry = useCallback((symbol) => {
  const venue = account.venue
  if (stagedOn(venue, symbol)) {
    // A plan is not at any exchange. It goes away by being put down.
    setStaged(null)
    return
  }
  const pos = positionOn(venue, symbol)
  if (!pos?.pending) return
  if (!pos.orderID) {
    account.notice('That order has no exchange id yet; wait for it to be acknowledged')
    return
  }
  Promise.resolve(account.cancel(pos.orderID, venue, symbol)).catch(() => {})
}, [account, positionOn, stagedOn, setStaged])

const stageAmount = useCallback((money) => {
  setStaged((cur) => (cur && money > 0 ? { ...cur, notional: money } : cur))
}, [setStaged])

/** The same, for an order the venue is already holding. */
const resizeToAmount = useCallback((symbol, money) => {
  const pos = positionOn(account.venue, symbol)
  if (!pos?.pending || !(money > 0)) return
  if (!pos.orderID) {
    account.notice('That order has no exchange id yet; wait for it to be acknowledged')
    return
  }
  if (!(pos.entry > 0)) return
  account.amendOrder(pos.orderID, account.venue, symbol, { qty: money / pos.entry })
    .catch(() => {
      // Already said, in the venue's own words.
    })
}, [account, positionOn])

const stageRisk = useCallback((which, money) => {
  setStaged((cur) => {
    if (!cur) return cur
    const gap = Math.abs(cur.entry - (which === 'sl' ? cur.sl : cur.tp))
    if (!(gap > 0) || !(cur.entry > 0)) return cur
    return { ...cur, notional: (money / gap) * cur.entry }
  })
}, [setStaged])

const commitLevel = useCallback((symbol, which, price) => {

  const venue = account.venue
  const plan = stagedOn(venue, symbol)
  const pos = plan || positionOn(venue, symbol)
  if (!pos) return

  // A level let go of on the wrong side goes back to where it was, and says
  // why. This is the only place it is refused: the chart lets it follow the
  // hand anywhere while it is carried, see carriedLevels. This used to send the
  // hand's price regardless, so a long's stop dropped above its entry was kept
  // above it.
  const open = pos.pending ? null : positionAt(account.positions, venue, symbol)
  const wrong = wrongSide(pos, which, price, open?.mark || 0)
  if (wrong) {
    account.notice(wrong)
    return
  }

  // A plan is not an order yet, and moving its level sends nothing.
  if (plan) {
    setStaged((cur) => (cur ? { ...cur, [which]: price } : cur))
    return
  }

  // A level added from the chart and not sent yet moves to where it was let go
  // of, and nothing leaves. It is sent from its own menu, the way a plan is
  // sent by its own click rather than by being dragged.
  if (pos[`${which}Added`]) {
    setAdded((prev) => {
      const key = mkey(venue, symbol)
      return prev[key] ? { ...prev, [key]: { ...prev[key], [which]: price } } : prev
    })
    return
  }

  // Only the level being dragged, plus whatever the exchange is already
  // holding. Moving the stop must not send a target the venue does not have.
  const next = levelAt(pos, which, price)

  // Where the hand left it, held until the venue answers.
  //
  // The doc comment above has always claimed this happens; nothing did it. The
  // drag was moved into the chart's own state, see the note in
  // useChartPointer's move handler, and letting go clears that state on the
  // spot, so between the release and the exchange's reply there was nothing
  // anywhere holding the price the level had been dropped at. The line fell
  // back onto whatever the venue still had, for exactly one round trip, and
  // then jumped forward again: drop a stop from 500 to 600 and you see 500
  // before you see 600.
  //
  // Only the level that moved. The other one is whatever it already was, and
  // writing `next` here instead would put a zero over it and take its line off
  // the chart for the length of the request.
  //
  // `${which}Set` is deliberately not touched. The order is in flight, not at
  // the venue, and until it lands the level is exactly what it was before: a
  // price the exchange has not agreed to yet. It goes solid when the answer
  // comes back and this draft is cleared, which is the one moment it is true.
  setDraftFor(venue, symbol, { ...pos, [which]: price })

  // An order that has not filled is protected through the order, not through
  // a position that does not exist yet. Same gesture, same levels, different
  // request, and on the venues that hang the bracket off the entry it is
  // the only request that can move it before the fill.
  const sent = pos.pending
    ? account.protectOrder(pos.orderID, venue, symbol, next)
    : account.protect(venue, symbol, next)

  sent
    .then(() => setDraftFor(venue, symbol, null))
    .catch(() => setDraftFor(venue, symbol, null))
}, [account, positionOn, stagedOn, setStaged, setDraftFor, setAdded])

// The protection waiting on a yes before it comes off: { venue, symbol,
// pending }, or null. App draws the question while this is set. See
// clearProtection.
const [clearing, setClearing] = useState(null)

/** Take the protection off a position, which is a real order and says so. */
const clearProtection = useCallback((symbol) => {
  const venue = account.venue
  const pos = chartPosition(account.positions, account.orders, venue, symbol)
  if (!pos) return
  if (!pos.tpSet && !pos.slSet) {
    // Nothing on the exchange to remove; at most a level still in the hand, or
    // one added and never sent.
    setDraftFor(venue, symbol, null)
    unadd(venue, symbol, 'both')
    return
  }
  // A resting order's levels can be set, so they have to be removable by the
  // same gesture. This used to return here, which made Delete on an unfilled
  // order do nothing at all and say nothing about it, and a control that
  // silently does nothing is worse than one that is not there.
  //
  // Asked first, in the terminal's own dialog rather than window.confirm: see
  // shared/ui/ConfirmDialog.jsx. Nothing is sent until confirmClear.
  setClearing({ venue, symbol, pending: pos.pending })
}, [account, setDraftFor, unadd])

/**
 * The yes to clearProtection's question.
 *
 * The position is read again rather than taken from when the question was
 * asked. The answer can take a while, and in that time the order may have
 * filled, or the protection may have come off some other way, and what is sent
 * has to be about what is there now.
 */
const confirmClear = useCallback(() => {
  const asked = clearing
  setClearing(null)
  if (!asked) return
  const { venue, symbol } = asked
  const pos = chartPosition(account.positions, account.orders, venue, symbol)
  if (!pos || (!pos.tpSet && !pos.slSet)) return
  const sent = pos.pending
    ? account.protectOrder(pos.orderID, venue, symbol, { tp: 0, sl: 0 })
    : account.protect(venue, symbol, { tp: 0, sl: 0 })
  Promise.resolve(sent).catch(() => {})
}, [account, clearing])

const cancelClear = useCallback(() => setClearing(null), [])

/**
 * Add a target, a stop, or both to what the chart has hold of, without sending.
 *
 * `which` is 'tp', 'sl' or 'both'. Only a level the venue is not already
 * holding is added. Proposed the way a plan's are, ATR-scaled from the series.
 *
 * Each level is measured from whichever of the entry and the mark is further
 * out on its own side, see proposeAdded in features/ticket/levels.js.
 */
const addLevels = useCallback((symbol, which, series) => {
  const venue = account.venue
  if (stagedOn(venue, symbol)) return
  const pos = positionOn(venue, symbol)
  if (!pos || !(pos.entry > 0)) return
  const open = pos.pending ? null : positionAt(account.positions, venue, symbol)
  const long = pos.side === 'long'
  const from = (basis) => (series
    ? proposeLevels(series, pos.side, basis)
    : (long
      ? { tp: basis * 1.01, sl: basis * 0.99 }
      : { tp: basis * 0.99, sl: basis * 1.01 }))
  const proposed = proposeAdded(pos.side, pos.entry, open?.mark || 0, from)
  setAdded((prev) => {
    const key = mkey(venue, symbol)
    return { ...prev, [key]: withAdded(prev[key], pos, which, proposed) }
  })
}, [account.venue, account.positions, stagedOn, positionOn, setAdded])

/**
 * Send what was added from the chart: 'tp', 'sl' or 'both'.
 *
 * The same protect call a dragged level makes, with the levels being sent at
 * their added prices and the rest exactly as the venue holds them, so sending
 * the target does not take a held stop off and does not send an added stop
 * nobody asked to send yet.
 */
const sendAdded = useCallback((symbol, which) => {
  const venue = account.venue
  const pos = positionOn(venue, symbol)
  if (!pos) return
  const going = addedGoing(pos, which)
  if (!going.length) return
  if (pos.pending && !pos.orderID) {
    account.notice('That order has no exchange id yet; wait for it to be acknowledged')
    return
  }
  const next = levelsSending(pos, going)
  const sent = pos.pending
    ? account.protectOrder(pos.orderID, venue, symbol, next)
    : account.protect(venue, symbol, next)
  // Kept on a refusal, so the level is still there to move and send again once
  // the toast has said what was wrong with it.
  Promise.resolve(sent)
    .then(() => { for (const w of going) unadd(venue, symbol, w) })
    .catch(() => {})
}, [account, positionOn, unadd])

/** Throw away everything added from the chart on one market and not sent. */
const discardAdded = useCallback((symbol) => {
  unadd(account.venue, symbol, 'both')
}, [account.venue, unadd])

/**
 * Send one level at a price, straight away.
 *
 * The right click of a target or a stop that was following the cursor, the way
 * right click sends a short that L has aimed. Everything else stays exactly as
 * the venue holds it: a held stop is sent back unchanged, and a stop added and
 * not sent is not sent with it.
 */
const sendLevelAt = useCallback((symbol, which, price) => {
  const venue = account.venue
  if (!(price > 0) || stagedOn(venue, symbol)) return
  const pos = positionOn(venue, symbol)
  if (!pos) return
  if (pos.pending && !pos.orderID) {
    account.notice('That order has no exchange id yet; wait for it to be acknowledged')
    return
  }
  // Said here, before anything is sent, rather than left to come back from the
  // venue as a code.
  const open = pos.pending ? null : positionAt(account.positions, venue, symbol)
  const wrong = wrongSide(pos, which, price, open?.mark || 0)
  if (wrong) {
    account.notice(wrong)
    return
  }
  const next = levelAt(pos, which, price)
  const sent = pos.pending
    ? account.protectOrder(pos.orderID, venue, symbol, next)
    : account.protect(venue, symbol, next)
  Promise.resolve(sent)
    .then(() => unadd(venue, symbol, which))
    .catch(() => {})
}, [account, stagedOn, positionOn, unadd])

  return {
    flattenSymbol, resizeToRisk, stageOrder,
    dropLevel, moveEntry, cancelEntry, stageAmount, resizeToAmount, stageRisk,
    commitLevel, clearing, clearProtection, confirmClear, cancelClear,
    addLevels, sendAdded, discardAdded, sendLevelAt,
  }
}

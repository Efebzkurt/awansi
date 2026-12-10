import { fmt } from '../../shared/lib/format.js'

// A target or a stop added from the chart, as decisions rather than gestures.
//
// The chart, its pointer and the ticket each hold part of the same few rules:
// what the gear offers, what a right click sends, when Escape throws the added
// levels away, where an added level is proposed, and which side of the price a
// level has to sit on. They are written here once, as functions of the position
// the chart draws, so the rules can be tested without a canvas, a mouse or an
// exchange. See test/levels.test.js.
//
// `position` throughout is what useTicket's positionOn hands the chart: side
// 'long' or 'short', entry, tp and sl, tpSet and slSet for what the venue holds,
// tpAdded and slAdded for what was added here and not sent, pending on an order
// that has not filled, and staged on a plan.

const both = (which) => (which === 'both' ? ['tp', 'sl'] : [which])

/**
 * Whether the entry carries the gear: a position or a resting order that can
 * still be given a target or a stop, or has one added and not sent. Never on a
 * plan, which is arranged by dragging its own proposal.
 */
export function showsGear(position) {
  if (!position || position.staged) return false
  return !(position.tp > 0) || !(position.sl > 0)
    || Boolean(position.tpAdded || position.slAdded)
}

/**
 * The gear's list, which the right-click menu on the line offers as well: what
 * can be added, and what was added and can be sent. Each item is [which, label].
 *
 * Adding both is only offered while neither is there, because "Add TP/SL" beside
 * a held stop would be offering a stop that cannot be added.
 */
export function levelOffers(position) {
  if (!position || position.staged) return { adds: [], sends: [] }
  const hasTp = position.tp > 0
  const hasSl = position.sl > 0
  const adds = []
  if (!hasTp) adds.push(['tp', 'Add TP'])
  if (!hasSl) adds.push(['sl', 'Add SL'])
  if (!hasTp && !hasSl) adds.push(['both', 'Add TP/SL'])
  const sends = []
  if (position.tpAdded) sends.push(['tp', 'Send TP'])
  if (position.slAdded) sends.push(['sl', 'Send SL'])
  if (position.tpAdded && position.slAdded) sends.push(['both', 'Send TP/SL'])
  return { adds, sends }
}

/**
 * What a right click sends while added levels are waiting: 'both', 'tp' or
 * 'sl', or '' when nothing is waiting and the click opens the menu instead.
 */
export function addedToSend(position) {
  if (!position || position.staged) return ''
  if (position.tpAdded && position.slAdded) return 'both'
  if (position.tpAdded) return 'tp'
  if (position.slAdded) return 'sl'
  return ''
}

/**
 * Whether Escape throws the added levels away.
 *
 * Only when something was added, and not while anything else owns Escape: an
 * open menu closes, a line in the hand goes back, a figure being retyped stops
 * being retyped, a level on the cursor is let go of. `busy` names those, and any
 * of them being set means this press is theirs.
 */
export function escapeDiscards(position, busy = {}) {
  return addedToSend(position) !== '' && !Object.values(busy).some(Boolean)
}

/**
 * Whether a level following the cursor has nothing left to aim at: the position
 * closed, a plan took its place, or the venue came to hold that level some other
 * way. `aiming` is { which } or null.
 */
export function aimingLost(aiming, position) {
  if (!aiming) return false
  return !position || Boolean(position.staged) || Boolean(position[`${aiming.which}Set`])
}

/**
 * What is wrong with a level at this price, or '' when nothing is.
 *
 * A long's target goes above the price and its stop below, a short's the other
 * way. The price is the mark on a filled position, where a level on the wrong
 * side fires the moment it rests, and the entry on an order that has not
 * filled. `mark` is the venue's mark for the position, 0 where there is none.
 */
export function wrongSide(position, which, price, mark = 0) {
  const ref = !position.pending && mark > 0 ? mark : position.entry
  if (!(ref > 0)) return ''
  const above = (which === 'tp') === (position.side === 'long')
  if (above ? price > ref : price < ref) return ''
  return `A ${which === 'tp' ? 'target' : 'stop'} on a ${position.side} goes `
    + `${above ? 'above' : 'below'} the ${position.pending ? 'order' : 'market'} price`
}

/**
 * What is wrong with moving an unfilled entry to this price, or '' when
 * nothing is.
 *
 * wrongSide from the other end. A long's entry goes between its stop and its
 * target, and carried past either of them it turns the stop into something
 * above the order and the target into something below it, which the venue
 * refuses and every figure on the chart reads inside out. Dragging the entry
 * past a long's stop was how a stop ended up above its entry after the stop
 * itself stopped being able to go there.
 *
 * Every level drawn counts, sent or only added, because the entry is checked
 * against what the chart shows beside it.
 */
export function entryCrosses(position, price) {
  if (!position || !(price > 0)) return ''
  const at = { ...position, entry: price, pending: true }
  for (const which of ['sl', 'tp']) {
    const level = position[which]
    if (!(level > 0) || !wrongSide(at, which, level)) continue
    const above = (which === 'sl') === (position.side === 'long')
    return `An order price on a ${position.side} goes `
      + `${above ? 'above' : 'below'} its ${which === 'sl' ? 'stop' : 'target'}`
  }
  return ''
}

/**
 * The levels to send when one moves to a price: that one at the price, the other
 * exactly as the venue holds it, and nothing the venue does not hold. Moving the
 * stop must not send a target that was only added, or only drawn.
 */
export function levelAt(position, which, price) {
  return {
    tp: which === 'tp' ? price : (position.tpSet ? position.tp : 0),
    sl: which === 'sl' ? price : (position.slSet ? position.sl : 0),
  }
}

/** Which of 'tp', 'sl' or 'both' are really waiting to be sent. */
export function addedGoing(position, which) {
  return both(which).filter((w) => position[`${w}Added`])
}

/**
 * The levels to send when added ones go: those at their added prices, the rest
 * as the venue holds them. Sending the target does not take a held stop off, and
 * does not send an added stop nobody asked to send yet.
 */
export function levelsSending(position, going) {
  return {
    tp: going.includes('tp') || position.tpSet ? position.tp : 0,
    sl: going.includes('sl') || position.slSet ? position.sl : 0,
  }
}

/**
 * Where added levels are proposed, from the entry and the mark.
 *
 * Each level comes off whichever of the two is further out on its own side. A
 * target measured from an entry the price has already passed would fire the
 * moment it was sent; a stop measured from a mark in profit lands above a long's
 * entry. So on a long the target comes off the higher of the two and the stop
 * off the lower, and the other way round on a short. `mark` is 0 on a resting
 * order, which has none, and both come off the price it waits at.
 * `propose(basis)` answers { tp, sl } around a price.
 */
export function proposeAdded(side, entry, mark, propose) {
  const ref = mark > 0 ? mark : entry
  const hi = Math.max(entry, ref)
  const lo = Math.min(entry, ref)
  const long = side === 'long'
  return {
    tp: propose(long ? hi : lo).tp,
    sl: propose(long ? lo : hi).sl,
  }
}

/**
 * One market's added levels after adding `which`.
 *
 * Only a level the venue is not holding and nothing is already added for. What
 * was added to a different side, or to a different order, is started over: it
 * belongs to something that is no longer on the chart.
 */
export function withAdded(cur, position, which, proposed) {
  const same = cur && cur.side === position.side
    && (cur.orderID || '') === (position.orderID || '')
  const next = same
    ? { ...cur }
    : { side: position.side, orderID: position.orderID || '', tp: 0, sl: 0 }
  for (const w of both(which)) {
    if (!position[`${w}Set`] && !(next[w] > 0)) next[w] = proposed[w]
  }
  return next
}

/** One market's added levels once `which` is sent or thrown away, or null when none are left. */
export function withoutAdded(cur, which) {
  if (!cur) return null
  const next = which === 'both' ? { ...cur, tp: 0, sl: 0 } : { ...cur, [which]: 0 }
  return next.tp > 0 || next.sl > 0 ? next : null
}

/**
 * The levels an order holds after a change, as a toast says them: "TP 0.0814",
 * "SL 0.07976", in that order, and nothing for a level of zero.
 *
 * A proposed level is arithmetic on the chart and arrives as a float with the
 * float's own noise in it; the venue rounds it to its tick when it is placed.
 * Printed raw, a stop read "SL 0.07976000000000001". Ten significant figures
 * keeps every price a venue lists and drops the noise.
 */
export function levelsSaid(tp, sl) {
  const plain = (n) => Number(n.toPrecision(10))
  const parts = []
  if (tp > 0) parts.push(`TP ${plain(tp)}`)
  if (sl > 0) parts.push(`SL ${plain(sl)}`)
  return parts
}

/**
 * Where a plan's entry is, which for a market order is the live price.
 *
 * A market order fills at whatever the market is when it goes, and its plan
 * used to stay at the price it was staged at, so the line on the chart and the
 * fill drifted apart as the market moved: a DOGEUSDT long staged at 0.08118
 * filled at 0.08125. A limit plan stays where it was put. Without a live price
 * a market plan keeps its own.
 */
export function planEntry(plan, livePrice) {
  if (!plan) return 0
  if (plan.mode === 'market' && livePrice > 0) return livePrice
  return plan.entry
}

/**
 * The TP and SL a plan is staged with.
 *
 * A close carries none: the venue refuses a bracket on a reduce-only order. An
 * order adding to a position starts from what already protects it, because the
 * venue holds one TP and one SL against the whole position and the levels an
 * add carries replace them: proposed fresh, a plan staged to add silently moved
 * the exits on the trade already open. Anything else gets a proposal.
 *
 * `held` is the position's protection as { tp, sl }, zero for none, or null
 * when nothing is open; `propose` makes a proposal when one is wanted.
 */
export function stagedLevels({ exit = false, held = null, propose = null } = {}) {
  if (exit) return { tp: 0, sl: 0 }
  if (held?.tp > 0 || held?.sl > 0) return { tp: held.tp > 0 ? held.tp : 0, sl: held.sl > 0 ? held.sl : 0 }
  return propose ? propose() : { tp: 0, sl: 0 }
}

/**
 * The TP and SL an entry goes out with.
 *
 * A staged plan's own, exactly: a level taken off the plan is zero and stays
 * off. They used to fall back to a fresh proposal whenever one was zero, so a
 * plan with its target and stop removed went out with both put back, found live
 * on a DOGEUSDT limit. Without a plan, a level being dragged, and past that the
 * fallback.
 */
export function sendingLevels(plan, draft, fallback) {
  if (plan) return { tp: plan.tp > 0 ? plan.tp : 0, sl: plan.sl > 0 ? plan.sl : 0 }
  return {
    tp: draft?.tp > 0 ? draft.tp : fallback.tp,
    sl: draft?.sl > 0 ? draft.sl : fallback.sl,
  }
}

/**
 * Which mouse button sends a staged plan: 'right', or '' for neither.
 *
 * Right click, whichever side the plan took. The first click chooses the side,
 * left for a long and right for a short; the second one sends what that click
 * arranged, and it is the same button either way.
 *
 * It used to be the button of the plan's own side. That reads well written down
 * and badly in the hand: finishing a trade meant remembering which button had
 * started it, and the left button is also the one that pans, takes hold of a
 * drawing and picks a level, so on a long the click that meant send was the
 * click that meant everything else. One button for every send leaves the left
 * one to the chart.
 *
 * A market plan is sent from the keyboard.
 *
 * `position` is the plan in the shape the chart draws, see stagedOn.
 */
export function planSendButton(position) {
  if (!position?.staged || position.kind === 'market') return ''
  return 'right'
}

/**
 * Whether the private stream's frame for a TP or SL leg goes without a toast of
 * its own.
 *
 * Setting a TP or SL is one act with one toast, TP and SL Set or TP Removed,
 * and at the venue it is a leg placed for each level and one withdrawn for each
 * level it replaces. Every one of those came back down the stream as Order
 * Accepted or Order Cancelled beside it, two or three toasts for one click. So
 * while a change on a market is out, and for a moment after its answer, the
 * frames for that market's legs are left to the toast that answer brings.
 *
 * `quiet` maps `venue:symbol` to { out, until }: how many changes are waiting
 * on the venue, and when the quiet after the last answer ends. A leg on another
 * market, or one placed from the venue's own app with nothing out here, still
 * says so.
 *
 * `held` is this tab's own copy of the order, where it has one. Hyperliquid's
 * report of an order ending is thin and does not say it was a target or a
 * stop, so the withdrawn stop arrived as a plain order and was announced as
 * Order Cancelled beside the change's own toast. The copy held here knows.
 */
export function levelLegQuiet(quiet, venue, o, now, held = null) {
  const purpose = o?.purpose === 'tp' || o?.purpose === 'sl' ? o.purpose : held?.purpose
  if (purpose !== 'tp' && purpose !== 'sl') return false
  const q = quiet?.get(`${venue}:${o.symbol}`)
  return Boolean(q) && (q.out > 0 || q.until > now)
}

/**
 * The title of the toast after a TP and SL are sent: what changed, and nothing
 * that did not.
 *
 * Both levels travel on every request, so the request alone cannot say what
 * happened: taking the TP off a position that never had an SL sends no TP and
 * no SL, and read as that it said TP and SL Removed. Compared with what was held
 * before, it says TP Removed. `was` and `now` are { tp, sl }, zero for none.
 */
export function levelsChangeTitle(was, now) {
  const verb = (w) => {
    const before = was?.[w] > 0 ? was[w] : 0
    const after = now?.[w] > 0 ? now[w] : 0
    if (after > 0) return before > 0 ? (before === after ? '' : 'Moved') : 'Set'
    return before > 0 ? 'Removed' : ''
  }
  const tp = verb('tp')
  const sl = verb('sl')
  if (tp && tp === sl) return `TP and SL ${tp}`
  if (tp && sl) return `TP ${tp}, SL ${sl}`
  if (tp) return `TP ${tp}`
  if (sl) return `SL ${sl}`
  return 'TP and SL Unchanged'
}

/**
 * What the cross on the entry line says, or null where the entry has no cross.
 *
 * It cancels either way, and what it cancels is not the same thing. A resting
 * order is at the venue and comes off the book, which is an instruction sent to
 * an exchange. A staged plan is lines in this browser: nothing has been sent, so
 * there is nothing at any exchange to recall, and putting it down trades nothing
 * and tells nobody. Both said "Cancel this order at the exchange", which reads,
 * on a plan, as though the plan had already gone.
 */
export function entryCrossSaid(position) {
  if (!position?.pending) return null
  return {
    label: 'Cancel this order',
    tip: position.staged
      ? 'Cancel this order. It has not been sent to the exchange'
      : 'Cancel this order at the exchange. Nothing traded',
  }
}

/**
 * What the question before a resize says, in words rather than in arrows.
 *
 * Retyping what a stop is worth does not move the stop. The line stays where it
 * was put and the size underneath it changes until the arithmetic is true, and
 * that is the part nobody expects: the figure typed is an outcome and the figure
 * changed is the order. Two numbers and an arrow leave that to be inferred, and
 * the reader who infers it wrong resizes their order by accident.
 *
 * `sends` is the other half, and it is not decoration. On an order the venue is
 * holding this amends that order at the exchange. On a staged plan it amends a
 * few numbers in this browser and no exchange hears anything.
 *
 * The level is named rather than pointed at. "A fill there" made the reader
 * carry the subject over from the sentence before it, and the two lines on the
 * chart are both somewhere a fill can happen. SL and TP because that is what
 * the captions on those lines say.
 *
 * `plan` is the shape Chart holds while the question is up, plus the level's
 * own price and whether the order is staged. `dp` is the market's price
 * decimals, so the level reads the way the axis beside it does.
 */
export function resizeSaid(plan, dp = 2) {
  const money = `${fmt(plan.money, 2)} ${plan.quoteAsset}`
  const which = plan.zone === 'sl' ? 'SL' : 'TP'
  const happens = plan.zone === 'entry'
    ? `The order will resize to be worth ${money}. `
      + `Its entry stays at ${fmt(plan.entry, dp)}.`
    : `The ${which} stays at ${fmt(plan.level, dp)}. `
      + `The order will resize so a fill on ${which} `
      + `${plan.zone === 'sl' ? 'loses' : 'gains'} ${money}.`
  return {
    happens,
    sends: plan.staged
      ? 'Nothing is sent. This order is not at the exchange yet.'
      : 'This amends the order at the exchange. Nothing has traded.',
    action: `${plan.toQty > plan.fromQty ? 'Increase' : 'Reduce'} the Order`,
  }
}

/**
 * Whether an entry's own frames are already being spoken for.
 *
 * levelLegQuiet's argument, one market over. Moving a stop entry on a venue
 * that will not amend one takes it off the book and puts another on, so the
 * stream carries a withdrawal and an acknowledgement for what the reader
 * experienced as dragging a line. Left alone, one gesture said "Amending
 * Order", "Order Cancelled", "Order Accepted" and "Order Amended", and the
 * loudest of those four is the one that is not true: nobody cancelled anything.
 *
 * So while an amendment on a market is out, and for a moment after its answer,
 * that market's entry frames are left to the toast the answer brings. An entry
 * on another market, or one placed from the venue's own app with nothing out
 * here, still announces itself.
 *
 * `quiet` has levelLegQuiet's shape: `venue:symbol` to { out, until }.
 */
export function entryMoveQuiet(quiet, venue, o, now) {
  if (o?.purpose && o.purpose !== 'entry') return false
  const q = quiet?.get(`${venue}:${o?.symbol}`)
  return Boolean(q) && (q.out > 0 || q.until > now)
}

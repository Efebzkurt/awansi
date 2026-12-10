// What one frame off the private stream does to what this tab is holding.
//
// Lifted out of the switch inside useAccount, where each case was a setState
// with the decision written inside the updater. The decisions are pure, what
// is held in, what should be held out, and they are where an order's
// lifecycle is settled, so they are worth being able to ask about directly.
//
// What stayed in the hook is what is not pure: the toasts, and the ref that
// remembers which orders this tab thought were live so a cancellation can be
// announced only for the ones it was watching.

/**
 * The key an order is held under.
 *
 * The venue's id where there is one, and ours otherwise. An order placed here
 * has a client id from the moment it is sent and gains the exchange's a moment
 * later, so both are needed, and the venue's is preferred, because that is
 * the only one a frame off the private stream carries.
 *
 * The venue is part of the key because two exchanges can hand out the same id.
 */
export function orderKey(venue, order) {
  return `${venue}:${order.venue_order_id || order.coid}`
}

/** Whether the venue is finished with an order. */
export function orderIsDone(status) {
  return status === 'filled' || status === 'canceled'
    || status === 'rejected' || status === 'expired'
}

/**
 * One position frame, applied to what is held.
 *
 * `now` is a parameter so the open time is decidable rather than observed.
 */
export function applyPosition(held, venue, position, now = Date.now()) {
  const key = `${venue}:${position.symbol}`

  // A zero-size position is a closed one. Venues report it rather than omitting
  // it, and keeping it would draw a flat position forever.
  if (!position.qty) {
    if (!(key in held)) return held
    const next = { ...held }
    delete next[key]
    return next
  }

  // When this position was opened, kept still.
  //
  // `at_ms` is the venue's timestamp on the frame, and the venues do not agree
  // about what it means: it can be the time the position was last updated, so
  // it moves with every tick of the mark. A list ordered by it is a list that
  // reshuffles while it is being read, and worse, the row somebody just
  // pressed jumps, because acting on a position is exactly what makes the venue
  // send a fresh frame about it.
  //
  // So the open time is the earliest this browser has ever seen for this
  // market, carried forward across every later frame. It is only ever the
  // venue's own figure or the moment the position first appeared here,
  // whichever is earlier; nothing about the sort can move once the position
  // exists.
  const had = held[key]
  const opened = had?.opened_ms || (position.at_ms > 0 ? position.at_ms : now)
  return { ...held, [key]: { ...position, opened_ms: opened } }
}

/**
 * One order frame, applied to what is held.
 *
 * Merged over what is there rather than replacing it. A frame off the private
 * stream is the venue's view of the order and carries only what the venue
 * knows: not our row id, and not the bracket a venue that keeps one inline
 * never reports as an order. Those arrive from the ledger, and overwriting the
 * entry would throw them away on the next tick the exchange sends.
 */
export function applyOrder(held, venue, order) {
  const key = orderKey(venue, order)

  if (orderIsDone(order.status)) {
    if (!(key in held)) return held
    const next = { ...held }
    delete next[key]
    return next
  }

  // The same order under a new venue id. Hyperliquid's modify replaces an
  // order and gives the replacement a new id under the same client id, and
  // what was held under the old key, our row id and the bracket, moves with it.
  const next = { ...held }
  let had = next[key]
  if (!had && order.coid) {
    const old = Object.keys(next).find((k) => k.startsWith(`${venue}:`) && next[k].coid === order.coid)
    if (old) {
      had = next[old]
      delete next[old]
    }
  }
  // A thin frame sends an empty string for what it does not know, and that
  // is not the order losing its type or its market.
  const known = Object.fromEntries(Object.entries(order).filter(([, v]) => v !== ''))
  next[key] = { ...had, ...known }
  return next
}

/**
 * The key one order is held under, found from whichever handle is in hand.
 *
 * The chart hands out our ledger row id where it has one and the venue's
 * otherwise, see chartPosition, so an id arriving here names the key on the
 * good days and one of the fields inside it on the rest. Both are looked for,
 * because the alternative is a caller that has to know which kind of id it is
 * holding before it can say anything about the order.
 *
 * '' when nothing matches, which is a caller referring to an order this tab is
 * not holding: it has just filled, or it was cancelled from somewhere else.
 */
export function findOrderKey(held, venue, id) {
  if (!id) return ''
  const direct = `${venue}:${id}`
  if (direct in held) return direct
  for (const [key, o] of Object.entries(held)) {
    if (!key.startsWith(`${venue}:`)) continue
    if (o.id === id || o.venue_order_id === id || o.coid === id) return key
  }
  return ''
}

/**
 * An amendment applied before the venue has answered for it.
 *
 * The chart draws the entry out of this map, so a line dragged to a new price
 * snapped back to the old one for the length of a round trip: the drag ends,
 * the drag state goes, and what is underneath it is still the order as it was.
 * Applying the change as the request goes out closes that window. The venue's
 * own answer lands on top a moment later and is what the numbers finally are,
 * it is the one that has been through the tick and the step, and a refusal
 * puts back what this was called with.
 *
 * Only the fields an amendment can carry, and only where they are worth
 * something: a change is {price}, {qty}, or both, and anything else about the
 * order is the venue's to report.
 */
export function applyAmend(held, venue, id, change) {
  const key = findOrderKey(held, venue, id)
  if (!key || !change) return held
  const had = held[key]
  const next = { ...had }
  // The trigger, where the caller named it. A stop entry's level lives here and
  // nowhere else: it has no price until it fires.
  if (change.trigger_price > 0) next.trigger_price = change.trigger_price
  // Whichever of the two this order's level lives in. A stop entry has no price
  // until it triggers, and writing one onto it would draw the order twice: once
  // where it rests and once where it was moved to.
  //
  // This reading stands for a caller that names the price on an order that has
  // only a trigger. It is what the chart used to do on every drag, and the
  // reason that bug was invisible: the line moved here while the order stayed
  // where it was at the venue.
  if (change.price > 0) {
    if (had.price > 0 || !(had.trigger_price > 0)) next.price = change.price
    else next.trigger_price = change.price
  }
  if (change.qty > 0) next.qty = change.qty
  return { ...held, [key]: next }
}

/**
 * The orders held once a TP and SL change has been answered.
 *
 * The server replaces only the level that changed: a TP asked for at the price
 * it already rests at is left at the venue, and nothing comes back for it. So
 * only two kinds of level leave this map. One that is no longer wanted, zero in
 * `now`, whose resting orders were withdrawn. And one the answer carries a
 * placement for, whether it landed or was refused, because the old order of
 * that kind was withdrawn to make room for it. Everything else is kept, and a
 * TP nobody moved stays on the chart while the SL beside it is dragged.
 *
 * `now` is { tp, sl } as sent, zero for none. `placed` is the answer's legs.
 */
export function applyLevels(held, venue, symbol, now, placed) {
  const legs = placed || []
  const replaced = (purpose) => !(now?.[purpose] > 0)
    || legs.some((o) => o.purpose === purpose)
  const next = { ...held }
  for (const [key, o] of Object.entries(next)) {
    if (o.venue !== venue || o.symbol !== symbol) continue
    if ((o.purpose === 'tp' || o.purpose === 'sl') && replaced(o.purpose)) delete next[key]
  }
  for (const o of legs) {
    if (o.status === 'rejected') continue
    next[`${venue}:${o.venue_order_id || o.coid}`] = { ...o, venue, symbol }
  }
  return next
}

/**
 * One order's fills added up: the quantity, and the notional that gives the
 * average price. `sum` is the running total, null for the first fill.
 *
 * The venue reports a fill per trade, and a market order that crosses two
 * resting orders is two trades: a close of 73 DOGE came down as Sold 32 and
 * Sold 41, two toasts for one click. The toast adds them up instead.
 */
export function addFill(sum, fill) {
  const qty = Math.abs(fill?.qty || 0)
  const price = fill?.price > 0 ? fill.price : 0
  return {
    side: sum?.side || fill?.side,
    symbol: sum?.symbol || fill?.symbol,
    qty: (sum?.qty || 0) + qty,
    notional: (sum?.notional || 0) + qty * price,
    count: (sum?.count || 0) + 1,
  }
}

/**
 * The toast for an order's fills so far: what traded, and at what average.
 *
 * Ten significant figures, which keeps every price and size a venue lists and
 * drops the noise that summing floats leaves: 0.001 + 0.002 is not 0.003.
 */
export function fillToast(sum, venueName) {
  const plain = (n) => Number(n.toPrecision(10))
  const avg = sum.qty > 0 ? sum.notional / sum.qty : 0
  return {
    kind: sum.side === 'buy' ? 'buy' : 'sell',
    title: `${sum.side === 'buy' ? 'Bought' : 'Sold'} ${plain(sum.qty)} ${sum.symbol}`,
    detail: `${sum.count > 1 ? 'average ' : ''}at ${plain(avg)} on ${venueName}`,
  }
}

/**
 * The toast for a notice the daemon raised about an account. Null when the
 * frame carries nothing to say. An error stays up like any other error toast.
 */
export function noticeToast(notice, venueName) {
  if (!notice || !notice.title) return null
  const where = venueName ? ` on ${venueName}` : ''
  return {
    kind: notice.level === 'error' ? 'error' : 'note',
    title: notice.title,
    detail: notice.detail ? notice.detail : `${notice.symbol || ''}${where}`.trim(),
  }
}

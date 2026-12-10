// Reading what the account holds, for whatever is drawing it.
//
// Every function here is pure and every one of them answers a question the
// chart or the blotter asks: what is resting on this market, which order owns
// the drag handles, what should be drawn for this symbol. They were the bottom
// two hundred lines of account.js, under the hook, where nothing that imported
// them wanted the hook and nothing that used the hook wanted them.

/**
 * The live orders in a ledger listing, keyed the way the stream keys them.
 *
 * Terminal orders are dropped on the way in: the ledger holds every order ever
 * placed and this map is only what is resting. 'submitting' is dropped too, and
 * deliberately, such a row has no exchange id yet, so it would key on its
 * client id while the stream's frame for the same order, keyed on the exchange
 * id it has by then, would land beside it rather than on it. Nothing draws a
 * submitting order, so seeding one can only produce a second entry for an order
 * that already has one.
 *
 * A target or a stop with no exchange id is dropped for the same reason. Those
 * rows were written without the id the venue gave them, see ClaimOrder, so
 * nothing the venue says can ever land on one: the stream lists the real order
 * beside it and the row is a second copy, and once the venue has
 * cancelled or fired it the row is an order that is not there at all.
 */
export function seedFromLedger(rows) {
  const seed = {}
  const keys = []
  for (const o of rows || []) {
    if (o.status !== 'open' && o.status !== 'partial') continue
    if ((o.purpose === 'tp' || o.purpose === 'sl') && !o.venue_order_id) continue
    const key = `${o.venue}:${o.venue_order_id || o.coid}`
    seed[key] = o
    keys.push(key)
  }
  return { seed, keys }
}

/**
 * The ledger's half of an order, under whatever the stream has already said.
 *
 * Per order, not per map, which is the whole of it. Spreading the seed under
 * the held map wholesale, `{ ...seed, ...held }`, looks like the same thing
 * and is not: where the stream had already delivered
 * an order, which it usually has, since it arrives within a second of
 * connecting and the seed is an HTTP round trip behind it, the entire seeded
 * entry was replaced by the venue's view of it, and the two fields the seed
 * exists for went with it. A bracket set on a resting order then survived being
 * set and vanished on the next reload, intermittently, depending on which of
 * the two won the race.
 *
 * The same order the frame handler uses: ledger underneath, venue on top. What
 * clashes is what the stream is the authority on, status, filled size, and
 * what matters here, our row id and the bracket, is absent from its frames
 * rather than zero in them, so it is not overwritten.
 */
export function mergeSeeded(held, seed) {
  const next = { ...held }
  for (const key of Object.keys(seed)) {
    next[key] = { ...seed[key], ...held[key] }
  }
  return next
}

/**
 * The protection resting on one market, as the exchange reports it.
 *
 * Read off the open orders rather than remembered from what was sent: an order
 * cancelled from the exchange's own app is one this terminal never hears about
 * except by its absence here.
 */
export function protectionFor(orders, venue, symbol) {
  let tp = 0
  let sl = 0
  for (const o of Object.values(orders)) {
    if (o.venue !== venue || o.symbol !== symbol) continue
    const level = o.trigger_price || o.price || 0
    if (level <= 0) continue
    if (o.purpose === 'tp') tp = level
    else if (o.purpose === 'sl') sl = level
  }
  return { tp, sl }
}

/**
 * Every entry order resting on one market, newest first.
 *
 * All of them, because there can be any number and the chart is the place you
 * would look to find that out. The order is the blotter's, newest first,
 * so a row in the list and a mark on the chart appear in the same sequence.
 */
export function restingEntriesFor(orders, venue, symbol) {
  const out = []
  for (const o of Object.values(orders)) {
    if (o.venue !== venue || o.symbol !== symbol) continue
    if (o.purpose && o.purpose !== 'entry') continue
    if (o.reduce_only) continue
    if (o.status !== 'open' && o.status !== 'partial') continue
    if ((o.price || o.trigger_price || 0) > 0) out.push(o)
  }
  return out.sort((a, b) => (b.at_ms || 0) - (a.at_ms || 0))
}

/**
 * The resting entry the chart hands its drag handles to.
 *
 * There can be several, and only one set of handles: dragging a stop has to
 * move the stop on some particular order. This used to be whichever order the
 * map yielded first, which is insertion order and therefore arbitrary, the
 * handles belonged to an order chosen by nothing, and the other orders were
 * not drawn at all. They are all drawn now, as marks on the axis; this picks
 * which one is also the full set of lines.
 *
 * Newest first, which is the blotter's order and the one already argued for
 * there: the order you are thinking about is nearly always the one you just
 * placed. Arbitrary is the only answer that was wrong.
 */
export function restingEntryFor(orders, venue, symbol, focusID = '') {
  const all = restingEntriesFor(orders, venue, symbol)
  // The one asked for, while it is still resting.
  //
  // Newest-first is a default, not an answer: with three orders on a market it
  // decides for you which one your drag handles belong to, and the other two
  // can only be watched. A click on a stub says which one is being worked on,
  // and this is where that is honoured.
  //
  // Falls back rather than answering nothing when the focused order is gone,
  // filled, cancelled, or from a market nobody is looking at any more. A chart
  // that drew no lines because a focus went stale would be a chart hiding the
  // order it does have.
  if (focusID) {
    const asked = all.find((o) => (o.venue_order_id || o.coid || '') === focusID)
    if (asked) return asked
  }
  return all[0] || null
}

/**
 * What the chart draws for one market.
 *
 * One shape whether it came from a filled position or an order still resting,
 * because the chart draws them the same way and should not have to ask. Every
 * field on it originates in something the exchange said; the two `*Set` flags
 * are the exception, and they exist precisely to say which levels it did not.
 *
 * `propose` supplies default levels for a position with no protection yet, so
 * there is something to take hold of and drag. They are marked unsent, drawn
 * dashed, and are not orders until they are let go of.
 */
export function chartPosition(positions, orders, venue, symbol, propose = null, focusID = '') {
  const p = positionAt(positions, venue, symbol)
  const levels = protectionFor(orders, venue, symbol)

  if (p) {
    const long = p.side === 'buy'
    // Two places a level can live, and the venue decides which.
    //
    // Most protection is an order resting beside the position, and that is
    // what `levels` finds. A venue can hold it on the position itself instead,
    // as a property of the position rather than an order in the book, so there is nothing for protectionFor to find and the
    // exchange reports it on the position frame as tp and sl.
    //
    // Read second, so a venue that does both cannot draw the same stop twice.
    // Counted as set either way, because both mean the same thing to the only
    // reader that matters: the exchange is holding this, it is not a proposal,
    // and it must not be drawn dashed.
    const heldTP = levels.tp > 0 ? levels.tp : (p.tp || 0)
    const heldSL = levels.sl > 0 ? levels.sl : (p.sl || 0)
    const tp = heldTP > 0 ? heldTP : (propose?.tp || 0)
    const sl = heldSL > 0 ? heldSL : (propose?.sl || 0)
    return {
      side: long ? 'long' : 'short',
      entry: p.entry,
      qty: p.qty,
      tp,
      sl,
      tpSet: heldTP > 0,
      slSet: heldSL > 0,
      liq: p.liq || 0,
      leverage: p.leverage || 0,
      // Where the venue marks it now, which is what a target or a stop on a
      // filled position has to be on the right side of. See wrongSide.
      mark: p.mark || 0,
      upnl: p.upnl || 0,
      margin: p.margin || 0,
      // The fill that opened it, where the venue said; see enteredFrom. The
      // chart draws a dotted path from that candle to the one forming now.
      enteredAt: p.entered_ms || 0,
      pending: false,
      venue,
      symbol,
    }
  }

  const resting = restingEntryFor(orders, venue, symbol, focusID)
  if (!resting) return null

  // Two places a resting order's protection can live, and which one depends on
  // whether the entry has filled. Resting as their own orders, protectionFor
  // finds them. Held as a plan on an entry that has not filled, only the
  // ledger's copy of this row can report them.
  const restTP = levels.tp > 0 ? levels.tp : (resting.tp || 0)
  const restSL = levels.sl > 0 ? levels.sl : (resting.sl || 0)

  return {
    side: resting.side === 'buy' ? 'long' : 'short',
    entry: resting.price || resting.trigger_price,
    qty: resting.qty,
    tp: restTP > 0 ? restTP : (propose?.tp || 0),
    sl: restSL > 0 ? restSL : (propose?.sl || 0),
    tpSet: restTP > 0,
    slSet: restSL > 0,
    liq: 0,
    pending: true,
    // Which sort of resting order it is decides which way price has to travel
    // to reach it, and the chart labels it accordingly.
    kind: resting.type === 'limit' ? 'limit' : 'stop',
    // Ours if this order was read out of the ledger, the exchange's otherwise.
    // The live frames a chart draws from carry only the exchange's, so reading
    // `id` alone here left every resting order uncancellable.
    orderID: resting.id || resting.venue_order_id || '',
    venue,
    symbol,
  }
}


/** Positions for one venue, as a list. */
export function positionsFor(positions, venue) {
  return Object.entries(positions)
    .filter(([k]) => k.startsWith(`${venue}:`))
    .map(([, v]) => v)
}

/** The open position on one market, if there is one. */
export function positionAt(positions, venue, symbol) {
  return positions[`${venue}:${symbol}`] || null
}

/** The exchange a symbol lists on, '' for the main list: XYZ:TSLAUSDC is xyz. */
export function dexOf(symbol) {
  const s = String(symbol || '')
  const i = s.indexOf(':')
  return i > 0 ? s.slice(0, i).toLowerCase() : ''
}

// How long an order is held before a list without it is believed. The venue
// pushes its list every few seconds and on any change, so a list that was on
// its way when the order was placed can still arrive without it.
export const LIST_GRACE_MS = 10_000

/**
 * The keys of held orders on one venue's exchange that its list of open
 * orders no longer has: ended while nobody heard, a socket down or a frame
 * missed. Only orders the venue has an id for, which a list could name, and
 * only once held for LIST_GRACE_MS. An order first found missing starts its
 * grace here, which is why `seenAt` is written to.
 */
export function goneFromList(held, venue, dex, ids, seenAt, now) {
  const listed = new Set(ids)
  const out = []
  for (const [k, o] of Object.entries(held || {})) {
    if (!k.startsWith(`${venue}:`) || !o?.venue_order_id) continue
    if (dexOf(o.symbol) !== dex || listed.has(o.venue_order_id)) continue
    const at = seenAt.get(k)
    if (at === undefined) {
      seenAt.set(k, now)
      continue
    }
    if (now - at >= LIST_GRACE_MS) out.push(k)
  }
  return out
}

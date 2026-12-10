import { shownSymbol } from '../../shared/lib/symbol.js'

// How long after a tab opens the venue is still telling it what was already
// there. The first pass lands as soon as the private stream authenticates,
// which is well inside this; the number is long enough to cover a slow venue
// and short enough that it cannot swallow an order somebody placed by hand,
// which takes a symbol, a size and two deliberate clicks to reach.
export const SETTLE_MS = 4000

// How long after a TP or SL change is answered its legs still arrive quietly.
// The stream's frames for them land within a second of the answer, or before
// it; the rest is for a slow socket.
export const LEGS_QUIET_MS = 5000

/**
 * Turn an order update into a toast, where it says something new.
 *
 * `legQuiet` is a TP or SL leg that a change sent from this tab placed or
 * withdrew, which that change's own toast has already described. See
 * levelLegQuiet. Only a status nobody knows is said regardless.
 */
export function announceOrder(o, toast, once, known, settling, legQuiet, now = Date.now()) {
  const id = o.venue_order_id || o.coid || ''
  if (legQuiet && o.status !== 'unknown') return
  switch (o.status) {
    case 'open':
      // Only the first acknowledgement is worth a toast. A resting order that
      // updates its remaining size is not news, and neither is one this tab was
      // already holding: the venue re-reports every open order on the
      // reconcile pass, and an amendment produces a fresh 'open' frame for the
      // order that was just moved. Both used to arrive as "order accepted",
      // once every thirty seconds and once per drag, the dedupe window is ten
      // seconds, so neither was caught by it.
      //
      // `settling` is the third of them: the pass that runs when the tab first
      // connects, where nothing is known yet and every resting order looked
      // new. See openedAt.
      if (!known && !o.filled_qty && !settling) {
        once(`open:${id}`, {
          kind: 'ok', title: 'Order Accepted',
          detail: `${shownSymbol(o.symbol)} \u00b7 ${o.venue_order_id || ''}`,
        })
      }
      break
    case 'rejected':
      // The press that sent it says why, in the venue's words. Hyperliquid's
      // stream reports the same order rejected without the reason, and on the
      // live venue before the press's answer arrived, so the report waits a
      // moment and is dropped if the press has spoken for it by then.
      if (o.coid && refusedHere(o.coid, now)) break
      setTimeout(() => {
        if (o.coid && refusedHere(o.coid, Date.now())) return
        toast({ kind: 'error', title: 'Order Rejected', detail: o.reject_reason || shownSymbol(o.symbol) })
      }, REFUSED_WAIT_MS)
      break
    case 'canceled':
      // Only for an order this tab was holding. Reconciliation closes rows the
      // exchange forgot about long ago, and a restart that settles five of them
      // is not five things the user just did.
      if (known) once(`cancel:${id}`, { kind: 'ok', title: 'Order Cancelled', detail: shownSymbol(o.symbol) })
      break
    case 'unknown':
      // The one state that needs saying out loud: the request went out and no
      // answer came back, so the order may or may not be resting. It is never
      // retried automatically.
      toast({
        kind: 'error', title: 'Order Status Unknown',
        detail: `${shownSymbol(o.symbol)}: the exchange did not answer. Check before resending.`,
      })
      break
    default:
      break
  }
}

// How long the stream's report of a rejection waits for the press that sent
// the order to answer. The refusal reaches the press within a second of the
// venue answering; this is that and some room.
export const REFUSED_WAIT_MS = 2000

// How long a refusal answered to a press keeps the stream's report of the same
// order quiet. The report arrives within a second or two; this covers a slow
// socket and is short enough to forget the id long before it could be reused.
const REFUSED_MS = 60000

// Client order ids whose refusal this tab has already shown, with when.
const refused = new Map()

/**
 * Remember that a press was answered with a refusal for this order, so the
 * venue reporting the same rejection is not announced a second time.
 */
export function noteRefused(coid, now = Date.now()) {
  if (!coid) return
  for (const [k, at] of refused) if (now - at > REFUSED_MS) refused.delete(k)
  refused.set(String(coid), now)
}

function refusedHere(coid, now) {
  const at = refused.get(String(coid))
  return at !== undefined && now - at <= REFUSED_MS
}

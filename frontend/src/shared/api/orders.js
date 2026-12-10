// Where the order routes are, and nothing else.
//
// Lifted out of useAccount, which had thirteen endpoint calls spelled out
// inside thirteen callbacks, each wrapped in its own toast and error handling.
// The toasts stay there, they are about what the person watching should be
// told. What moves here is the half that is a fact about the server: the path,
// the verb, and the hints the order routes accept.
//
// The path builders are exported separately from the calls that use them so
// they can be tested without a network. Getting one wrong does not throw: an
// unescaped id or a missing hint answers 400 or 404 about an order that exists,
// which is the sort of failure that reads as the order being gone.

import { send as post, authFetch } from './session.js'

/**
 * The venue and symbol hints an order route accepts.
 *
 * Only ever hints. The server finds the order by id and uses these to narrow
 * the search when the id is the venue's rather than ours, two exchanges can
 * hand out the same one, and our own row names its venue while the venue's id
 * does not. An absent hint is not an error, which is why they are omitted
 * rather than sent empty.
 */
export function orderHints(venue, symbol) {
  const q = new URLSearchParams()
  if (venue) q.set('venue', venue)
  if (symbol) q.set('symbol', symbol)
  const s = q.toString()
  return s ? `?${s}` : ''
}

/** One order, by whichever id the caller happens to hold. */
export function orderPath(id, venue, symbol) {
  return `/api/orders/${encodeURIComponent(id)}${orderHints(venue, symbol)}`
}

/** The levels on one resting order. */
export function orderProtectPath(id, venue, symbol) {
  return `/api/orders/${encodeURIComponent(id)}/protect${orderHints(venue, symbol)}`
}

/**
 * One market on one venue.
 *
 * Both segments are escaped even though neither has ever needed it: a symbol is
 * uppercase letters and a venue is one of three words. They are escaped because
 * the day one of them is not, the failure is a path that means something else.
 */
export function positionPath(venue, symbol, action) {
  return `/api/positions/${encodeURIComponent(venue)}/${encodeURIComponent(symbol)}/${action}`
}

// --- the calls ---------------------------------------------------------------

/** Every order this account has placed lately, ours and the venue's alike. */
export function listOrders() {
  return authFetch('/api/orders')
}

/** Send one. The coid is the caller's, because it is what makes a retry safe. */
export function placeOrder(body) {
  return post('/api/orders', { body })
}

export function cancelOrder(id, venue, symbol) {
  return post(orderPath(id, venue, symbol), { method: 'DELETE' })
}

/** `change` carries only what is changing: {qty}, {price}, or both. */
export function amendOrder(id, venue, symbol, change) {
  return post(orderPath(id, venue, symbol), { method: 'PATCH', body: change })
}

export function protectOrder(id, venue, symbol, levels) {
  return post(orderProtectPath(id, venue, symbol), { body: levels })
}

/** `fraction` is how much of the position to take off, between 0 and 1. */
export function closePosition(venue, symbol, body) {
  return post(positionPath(venue, symbol, 'close'), { body })
}

export function protectPosition(venue, symbol, levels) {
  return post(positionPath(venue, symbol, 'protect'), { body: levels })
}

/**
 * Move margin into or out of one isolated position.
 *
 * `amount` is signed: positive adds to the position's own margin, negative
 * takes it off. One field, the way the venue's own request is one field and a
 * direction, so there is no second place for the two to disagree.
 *
 * Never retried. The exchange takes a transfer rather than a balance, so a
 * second send moves the money a second time, and a request that timed out has
 * to be looked at before it is repeated.
 */
export function adjustMargin(venue, symbol, amount) {
  return post(positionPath(venue, symbol, 'margin'), { body: { amount } })
}

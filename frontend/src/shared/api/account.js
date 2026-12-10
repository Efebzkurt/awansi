// The account routes: what is connected, what it holds, what it may use.
//
// The other half of what came out of useAccount. Same rule as orders.js, the
// path and the verb live here, the toasts and the state stay in the hook.

import { send as post, authFetch } from './session.js'

/**
 * The balances, asked for fresh.
 *
 * `fresh=1` makes the server ask the venue rather than answer from the last
 * private-stream frame. Only worth it where the number is about to be read for
 * a decision, opening the ticket, or after something moved money.
 */
export function fetchBalances() {
  return authFetch('/api/balances?fresh=1')
}

/** Which keys are connected, and which venues this daemon carries at all. */
export function fetchExchanges() {
  return authFetch('/api/exchanges')
}

/**
 * The per-symbol leverage ceilings, which need a signature to read.
 *
 * Read behind a signed request, so a signed-out page shows the public figure
 * until this lands.
 */
export function fetchLeverage(venue) {
  return authFetch(`/api/leverage?venue=${encodeURIComponent(venue)}`)
}

export function connectExchange(payload) {
  return post('/api/exchanges', { body: payload })
}

/**
 * Ask the server to make a Hyperliquid API wallet for this wallet to approve.
 *
 * Answers with the API wallet's address and the typed data the wallet is to
 * sign. The API wallet's own key is made on the server and stays there.
 */
export function mintHyperliquidAgent(address, chainId) {
  return post('/api/exchanges/hyperliquid/agent', { body: { address, chain_id: chainId } })
}

/**
 * Hand the wallet's signed approval back, which ends in a connected key.
 */
export function approveHyperliquidAgent(signature) {
  return post('/api/exchanges/hyperliquid/approve', { body: { signature } })
}

/**
 * How each market on one venue is margined, cross or isolated.
 *
 * Signed, like the leverage ladder, and for the same reason: it is a fact about
 * this account rather than about the market. An empty map is a real answer, not
 * a failure.
 *
 * Named, a market is read from the venue even with nothing open on it, which
 * the answer otherwise knows only from a position.
 */
export function fetchMarginTypes(venue, symbol = '') {
  const one = symbol ? `&symbol=${encodeURIComponent(symbol)}` : ''
  return authFetch(`/api/margin-types?venue=${encodeURIComponent(venue)}${one}`)
}

/**
 * Put one market into cross or isolated.
 *
 * Per market. Refused while that market has a position open, arriving as a
 * 409 with a sentence.
 */
export function setMarginType(venue, symbol, mode) {
  return post('/api/margin-type', { body: { venue, symbol, mode } })
}

/**
 * Set one market's leverage at the venue.
 *
 * Per market: there is no account-wide leverage. Refused over the market's ceiling, and by the venue where an open
 * position cannot carry the change, arriving as a sentence either way.
 */
export function setLeverage(venue, symbol, leverage) {
  return post('/api/leverage', { body: { venue, symbol, leverage } })
}

/** Re-run the venue's checks against a key already stored on the server. */
export function verifyExchange(venue) {
  return post(`/api/exchanges/${encodeURIComponent(venue)}/verify`, { body: {} })
}

export function disconnectExchange(venue) {
  return post(`/api/exchanges/${encodeURIComponent(venue)}`, { method: 'DELETE' })
}

/**
 * Every active challenge the Propr key holds, `{ accounts: [{ account_id,
 * label, balance, trial, started_at, trading }] }`, the traded one marked.
 */
export function proprAccounts() {
  return post('/api/propr/accounts', { method: 'GET' })
}

/**
 * Trade another of the key's challenges. Refused while the one traded now
 * has a position or an order open, in a sentence that says so.
 */
export function chooseProprAccount(accountId) {
  return post('/api/propr/account', { method: 'PUT', body: { account_id: accountId } })
}

/** Which exchange the terminal is pointed at, remembered on the account. */
export function selectVenue(venue) {
  return post('/api/venue', { body: { venue } })
}

/**
 * The balance and positions as the daemon reads them, for a tab that cannot
 * reach the venue itself. See useHyperliquidAccount.
 */
export function fetchPositions(venue) {
  return authFetch(`/api/positions?venue=${encodeURIComponent(venue)}`)
}

/**
 * Tell the daemon which of this account's orders the tab saw end or fill, so
 * it asks the venue about them: the ledger follows, and a filled entry gets
 * its bracket. Nothing the tab says is taken as fact, only as when to look.
 */
export function reportObserved(venue, orders) {
  return post(`/api/account/${encodeURIComponent(venue)}/observed`, { body: { orders } })
}

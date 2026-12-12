import hyperliquid from '../../assets/hyperliquid.svg'
import propr from '../../assets/propr.svg'

/**
 * The exchange the terminal serves, and the one anything without a venue of
 * its own belongs to: a signed out visitor, a key built before the daemon
 * said, a row restored from storage.
 */
export const DEFAULT_VENUE = 'hyperliquid'

/**
 * A venue's logo. Names rather than an array, because callers have a venue
 * string in hand and an unknown one has to answer with nothing rather than with
 * the wrong logo.
 */
const LOGOS = { hyperliquid, propr }

/** A venue's square emblem, for every slot that shows an exchange beside a name. */
export function emblemFor(venue) {
  return logoFor(venue)
}

export function logoFor(venue) {
  return LOGOS[String(venue || '').toLowerCase()] || null
}

/**
 * A venue's name as the venue writes it.
 *
 * The wire carries these lower case, which is right for a key in a map and
 * wrong on screen. An unknown venue is capitalised and handed back rather than
 * dropped, so a name the daemon sends before this list hears about it still
 * reads as a name.
 */
const NAMES = { hyperliquid: 'Hyperliquid', propr: 'Propr' }

export function nameOf(venue) {
  const v = String(venue || '').toLowerCase()
  return NAMES[v] || (v ? v.charAt(0).toUpperCase() + v.slice(1) : '')
}

/**
 * Venues whose daemon moves a position's mark and profit itself, from the
 * venue's own price feed. Propr does not resend a position when its mark
 * moves, so the daemon works the figure out from Propr's marks (see
 * internal/exchange/propr/stream.go); carried again in the browser to
 * Hyperliquid's mark, it would drift from Propr's own screen.
 */
export const VENUE_MARKED = new Set(['propr'])

/**
 * How a connection reads at a glance: 'ok' connected and answering, 'bad'
 * connected but the exchange is not, 'none' no key here.
 *
 * Lifted out of the header so the panel and the button cannot disagree about
 * what a venue's state is.
 */
export function statusOf(venue, connections, streams) {
  const c = connections?.find((x) => x.venue === venue)
  if (!c) return 'none'
  if (c.status !== 'ok') return 'bad'
  const s = streams?.[venue]
  if (s && s.connected === false) return 'bad'
  return 'ok'
}

// Where money goes in and out of a Hyperliquid account: the exchange's own
// app, with the account's wallet. The API wallet this terminal holds cannot.
export const HYPERLIQUID_APP = 'https://app.hyperliquid.xyz/portfolio'

// Propr's own app, where its accounts, challenges and payouts are. A Propr
// account's money is the firm's: nothing is deposited into it from here.
export const PROPR_APP = 'https://app.propr.xyz'

/**
 * The account menu's way to an exchange's own app for the money, by the
 * exchange the terminal is on: Hyperliquid's to deposit and withdraw, Propr's
 * for its account. Null for an exchange with none.
 */
export function moneyLinkFor(venue) {
  if (venue === 'hyperliquid') return { href: HYPERLIQUID_APP, label: 'Deposit & Withdraw', host: 'app.hyperliquid.xyz' }
  if (venue === 'propr') return { href: PROPR_APP, label: 'Open Propr', host: 'app.propr.xyz' }
  return null
}

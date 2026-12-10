// The leverage ladder each venue gave last time, so the dialog opens on the real
// ceiling instead of the fallback.
//
// The signed request that fetches this is a round trip to the exchange, and
// until it lands the size control caps at 25x, which is not a cosmetic wait:
// somebody who opens the leverage dialog in that window is told 25 is the most
// this market allows, on a market that goes to 125. Remembering the last answer
// closes the window for everybody who has been here before.
//
// A guess, so it is only ever used for the shape of a control. The server does
// the real check on the way to the venue and does not consult this, which is why
// a stale ceiling here cannot send an order the exchange would refuse.
// Its own key. It shared tb.leverage.v1 with the default multiplier the ticket
// remembers, which stores a bare number there: each write clobbered the other,
// this cache never read back, and the default reset to 10.
const LIMITS_KEY = 'tb.leverage-limits.v1'

export function rememberLeverage(venue, limits) {
  if (!venue || !limits) return
  try {
    const all = JSON.parse(localStorage.getItem(LIMITS_KEY) || '{}')
    all[venue] = limits
    localStorage.setItem(LIMITS_KEY, JSON.stringify(all))
  } catch {
    // A browser refusing storage waits for the round trip, as before.
  }
}

export function recallLeverage(venue) {
  if (!venue) return null
  try {
    const all = JSON.parse(localStorage.getItem(LIMITS_KEY) || '{}')
    const one = all[venue]
    return one && typeof one === 'object' ? one : null
  } catch {
    return null
  }
}

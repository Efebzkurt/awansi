// Whose arrangement this browser is holding.
//
// The terminal keeps its arrangement in localStorage under `tb.*` keys: the
// palettes, the indicators, the widgets on the desk, the drawings, the
// trades widget's settings. Those keys were the browser's, not anybody's, so
// a visitor signed out saw the screen of whoever had last signed in here, and
// an account signing in after another one started from the other's screen
// and saved it to its own.
//
// Now they belong to whoever is here. When that changes, the keys on hand are
// set aside under the one they belonged to (`<key>@<owner>`) and the newcomer's
// own set, if they left one here before, is put back. Set aside rather than
// deleted: some of it, the drawings among it, lives nowhere but this browser,
// and signing out is not asking for it to be thrown away. A signed-in
// account's arrangement on the server is applied over its set as before, see
// app/workspace.js.
//
// Owners are named as useWatchlist names them: `u:<id>` for an account,
// `guest` for a visitor signed out.

const MARK = 'tb.owner.v1'
const LAST_ME = 'tb.me.last.v1'
const PREFIX = 'tb.'
const STASH = '@'

// The browser's own, kept whoever is here: who was here last (for the paint
// before the server answers) and the exchanges' leverage ladders, which are
// public facts about a market rather than anybody's choices.
const DEVICE = new Set([MARK, LAST_ME, 'tb.leverage-limits.v1'])

// Keys that already carry their owner in their name, see Watchlist.jsx.
const NAMED = /^tb\.watchlist\.v1:/

// The arrangement found on a first visit after this was written, when the
// last answer said an account was signed in but nobody is now. It was that
// account's, which one is not known, so it waits for the next account to sign
// in here, which is the same person nearly always.
const UNCLAIMED = 'unclaimed'

// Read before anything answers, so it says who was here on the last visit
// rather than on this one.
const lastAuthed = (() => {
  try { return Boolean(JSON.parse(localStorage.getItem(LAST_ME) || 'null')?.authed) } catch { return false }
})()

const isAccount = (owner) => typeof owner === 'string' && owner.startsWith('u:')

function ownedKeys() {
  const out = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k && k.startsWith(PREFIX) && !k.includes(STASH) && !DEVICE.has(k) && !NAMED.test(k)) out.push(k)
  }
  return out
}

function stashedFor(owner) {
  const tail = `${STASH}${owner}`
  const out = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k && k.startsWith(PREFIX) && k.endsWith(tail)) out.push(k)
  }
  return out
}

// Set the keys on hand aside under `from`, and put `to`'s back. Says whether
// anything on screen is now out of date.
//
// One exception: an account signing in here for the first time, with nothing
// of its own set aside and nothing unclaimed, keeps the guest's screen. That
// is the person who was just arranging it signing in, and starting them over
// would throw their arrangement away the moment they made an account. It
// cannot be another account's: a sign-out sets that aside first.
function swap(from, to) {
  if (from === 'guest' && isAccount(to) && !stashedFor(to).length && !stashedFor(UNCLAIMED).length) {
    localStorage.setItem(MARK, to)
    return false
  }
  let moved = false
  for (const k of ownedKeys()) {
    if (from) localStorage.setItem(`${k}${STASH}${from}`, localStorage.getItem(k))
    localStorage.removeItem(k)
    moved = true
  }
  let back = stashedFor(to)
  let source = to
  if (!back.length && isAccount(to)) {
    back = stashedFor(UNCLAIMED)
    source = UNCLAIMED
  }
  const tail = `${STASH}${source}`
  for (const k of back) {
    localStorage.setItem(k.slice(0, -tail.length), localStorage.getItem(k))
    localStorage.removeItem(k)
    moved = true
  }
  localStorage.setItem(MARK, to)
  return moved
}

/**
 * Make this browser's arrangement `owner`'s. Returns true when the keys were
 * changed under a page that has already read them, which then has to load
 * again to show the right screen.
 *
 * @param {string} owner
 */
export function claimStorage(owner) {
  if (!owner) return false
  try {
    const was = localStorage.getItem(MARK)
    if (was === owner) return false
    if (was === null) {
      // The first visit since this was written. Whatever is here is the
      // arrangement of whoever was here last: kept by an account arriving
      // as one, set aside for the next account if a guest is arriving after
      // one, and the guest's own otherwise.
      if (owner === 'guest' && lastAuthed) return swap(UNCLAIMED, owner)
      localStorage.setItem(MARK, owner)
      return false
    }
    return swap(was, owner)
  } catch {
    // A browser refusing storage has nothing to hand to the wrong person.
    return false
  }
}

const RELOADED = 'tb.owner.reloaded'
const RELOAD_GAP_MS = 15000

/**
 * Load the page again for a change of owner, but never twice in a row: two
 * answers that disagree about who is here, again on the next load, would
 * otherwise be a page that never stops loading.
 */
export function reloadOnce() {
  try {
    const at = Number(sessionStorage.getItem(RELOADED)) || 0
    if (Date.now() - at < RELOAD_GAP_MS) return
    sessionStorage.setItem(RELOADED, String(Date.now()))
  } catch {
    return
  }
  location.reload()
}

/** Signing out: set the account's arrangement aside before the page goes. */
export function leaveAccount() {
  try {
    const was = localStorage.getItem(MARK)
    if (isAccount(was)) swap(was, 'guest')
  } catch {
    // As above.
  }
}

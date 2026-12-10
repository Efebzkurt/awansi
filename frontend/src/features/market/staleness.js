// Which half went quiet, in words.
//
// The status badge draws "Stale 41s" for two unrelated faults. One is our own
// socket: it is in OPEN and delivering nothing, which only the browser can
// measure, because a server that has stopped sending cannot report that it has
// stopped sending. The other is the venue feed: the daemon's socket to the
// exchange is open and carrying nothing, and the daemon says so in the age it
// puts on every status frame.
//
// A refresh fixes both, which is why they were never told apart: the terminal
// came back and the evidence went with it. So the browser writes down which
// one it saw, the daemon logs it beside its own account of the same minute,
// and the next occurrence names itself.
//
// Pure, and a hook away from where it is used, because everything it reads is
// rewritten several times a second and the rule under test is when to speak
// rather than what the numbers happen to be.

// The longest quiet worth putting a number on. A feed that has taken no frame
// at all reports an enormous sentinel age meaning "no idea", and the badge
// refuses to draw a number off it. See AGE_LIMIT_MS in TerminalHeader.
const AGE_LIMIT_MS = 24 * 60 * 60 * 1000

const secs = (ms) => `${Math.round(ms / 1000)}s`

/**
 * reportStale decides what to say about one reading of the terminal's health.
 *
 * `prev` is the episode returned last time, or null while everything was fine.
 * The sample is `{ online, silentMs, status, market, atMs }`: the socket's own
 * state, the worst venue status on screen and the market it belongs to.
 *
 * It returns the episode to carry into the next reading and, at most once per
 * fault, a line to report. The same episode object comes back untouched while
 * nothing has changed, so the caller can compare by identity.
 */
export function reportStale(prev, { online, silentMs, status, market, atMs }) {
  const age = Number(status?.age_ms) || 0
  const measured = age > 0 && age <= AGE_LIMIT_MS
  const quiet = Number(silentMs) || 0

  let reason = null
  if (!online) reason = 'offline'
  // Our own socket outranks whatever it last said about a venue: every figure
  // on the screen is drawn from the last frame that arrived, and that frame is
  // now this old. The badge reads it in the same order.
  else if (quiet > 0) reason = 'socket'
  else if (status?.stale && measured) reason = 'venue'

  if (!reason) {
    if (!prev) return { episode: null, note: null }
    return {
      episode: null,
      note: `live again after ${secs(atMs - prev.startedAt)}, it was ${prev.was}`,
    }
  }

  // The same fault, still running. Nothing to add: this is read four times a
  // second and one outage is one line.
  if (prev && prev.reason === reason) return { episode: prev, note: null }

  let note = 'went stale: no socket to the daemon'
  let was = 'the daemon out of reach'
  if (reason === 'socket') {
    note = `went stale: our own socket, quiet ${secs(quiet)}`
    was = 'our own socket'
  } else if (reason === 'venue') {
    const socket = status?.connected ? 'its socket still connected' : 'its socket disconnected'
    note = `went stale: the ${market} feed, ${secs(age)} old, ${socket}`
    was = `the ${market} feed`
  }

  // A fault that replaced another one keeps the first one's clock, so the
  // recovery reports the whole outage rather than its last stretch.
  return { episode: { reason, was, startedAt: prev ? prev.startedAt : atMs }, note }
}

// The arrangement of the terminal, kept with the account.
//
// Everything in here, the palettes, the indicators under each chart, the
// watchlist, how the window is split, which depth view is up, is already
// remembered in localStorage. That makes it a property of one browser on one
// machine: signing in from a laptop got the defaults back, and a cleared cache
// got them back too. This carries the same document to the server, so a
// signed-in account opens the screen it left, wherever it opens it.
//
// The rules it follows, in order of how much trouble each one saves:
//
//   * The local copy still runs everything. The server is a backup and a way to
//     move between machines, not the source of truth, a signed-out visitor
//     and a daemon with no accounts at all keep working exactly as they did,
//     on localStorage alone.
//   * It loads once, on the way in, and only over a screen nobody has touched
//     yet. Applying a saved layout on top of somebody who is already arranging
//     one is the behaviour that makes people distrust sync.
//   * It saves on a delay, and only what changed. Dragging a colour picker
//     produces a change per frame; one PUT a second and a half after the hand
//     stops is what should reach the database.

import { useEffect, useRef } from 'react'
import { fetchWorkspace, saveWorkspace } from '../shared/api/workspace.js'

// How long the screen has to be still before an arrangement is saved.
const SAVE_AFTER_MS = 1500

/** The stored arrangement, or null. Never throws: this is a convenience. */
export async function loadWorkspace() {
  try {
    const r = await fetchWorkspace()
    if (!r.ok) return null
    const body = await r.json()
    return body?.workspace ?? null
  } catch {
    return null
  }
}

// The least time between two reads of the account's copy on coming back to
// the window. Focus and a tab becoming visible usually arrive together.
const REFRESH_GAP_MS = 2000

/**
 * Keep the account's copy in step with this screen.
 *
 * @param {{authed: boolean}} me
 * @param {object} snapshot   what the terminal looks like right now
 * @param {(doc: object) => void} apply   put a stored arrangement on screen
 * @param {(doc: object) => void} [refresh]   take what another machine has
 *   changed since, read again each time this window is come back to
 */
export function useWorkspace(me, snapshot, apply, refresh) {
  // Whether the one load has started. A ref rather than state: nothing renders
  // differently for it, and it must not be able to run twice.
  const loaded = useRef(false)
  // Whether it has answered. Nothing is saved before then: a save that went
  // out while the account's copy was still on its way would write this
  // screen's defaults over the arrangement it was about to load.
  const ready = useRef(false)
  // What the server last confirmed, as text. The comparison is on the document
  // rather than on React identities, so a re-render that changes nothing does
  // not write, and neither does the load itself.
  const saved = useRef(null)
  // A save waiting out its delay. A refresh does not land on top of one: the
  // change it is carrying is newer than anything the server has.
  const pending = useRef(false)
  const applyRef = useRef(apply)
  applyRef.current = apply
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  // Saving needs an account.
  const may = Boolean(me?.authed)

  useEffect(() => {
    if (!me?.authed) {
      // Signed out, or signed out again. The next sign-in loads afresh rather
      // than carrying the last account's screen into this one.
      loaded.current = false
      ready.current = false
      saved.current = null
      return
    }
    if (loaded.current) return
    loaded.current = true
    let alive = true
    loadWorkspace().then((doc) => {
      if (!alive) return
      ready.current = true
      if (!doc) return
      saved.current = JSON.stringify(doc)
      applyRef.current?.(doc)
    })
    return () => { alive = false }
  }, [me?.authed])

  useEffect(() => {
    if (!may || !ready.current || !snapshot) return
    const doc = JSON.stringify(snapshot)
    if (doc === saved.current) return
    pending.current = true
    const t = setTimeout(() => {
      pending.current = false
      // Optimistic: the local copy is what the screen runs on either way, and a
      // failed save is worth one retry on the next change rather than a toast
      // about a preference.
      saved.current = doc
      saveWorkspace(snapshot).catch(() => {
        saved.current = null
      })
    }, SAVE_AFTER_MS)
    return () => { clearTimeout(t); pending.current = false }
  }, [may, snapshot])

  // Coming back to the window, ask again. The same account may have changed
  // something on another machine while this one sat in the background.
  useEffect(() => {
    if (!may) return
    let last = 0
    let alive = true
    const again = () => {
      if (document.visibilityState === 'hidden') return
      if (!ready.current || pending.current || !refreshRef.current) return
      const now = Date.now()
      if (now - last < REFRESH_GAP_MS) return
      last = now
      loadWorkspace().then((doc) => {
        if (!alive || !doc || pending.current) return
        refreshRef.current?.(doc)
      })
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      alive = false
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [may])
}

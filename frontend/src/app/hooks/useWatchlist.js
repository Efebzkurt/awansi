import { useCallback, useEffect, useState } from 'react'
import { loadWatchlist, saveWatchlist } from '../../features/watchlist/Watchlist.jsx'
import { loadSeed } from '../../shared/api/market.js'

/**
 * The watchlist.
 *
 * Held above the panel because it outlives it: the list is what you keep, the
 * widget is one look at it, and whether the widget is on the desk is the
 * dock's business, see app/dock. `null` means nothing has been saved and the
 * seed has not arrived yet, which is a different state from an empty list you
 * emptied yourself, one of them should be filled in for you and the other
 * must not be.
 *
 * The list belongs to whoever `owner` names: an account (`u:<id>`), a visitor
 * signed out (`guest`), or nobody yet (`''`, while the server is asked who is
 * here). A signed-in account's list is its own, on every machine it signs in
 * on, and the record of it is the account's workspace on the server, see
 * app/workspace.js. What this keeps in the browser is only a copy of it, filed
 * under the account, so the screen has something to draw before the server
 * answers and so nobody else who uses this browser sees it: signed out, the
 * list is the guest's, starting from the seed.
 *
 * @param {string} owner
 */
export function useWatchlist(owner) {
  const [held, setHeld] = useState(() => ({ owner, rows: owner ? loadWatchlist(owner) : null }))

  // A new owner takes their own list at once, in the same render, rather
  // than one render later in an effect: a frame of the last owner's rows is a
  // frame in which they could be saved under the new one.
  let cur = held
  if (held.owner !== owner) {
    cur = { owner, rows: owner ? loadWatchlist(owner) : null }
    setHeld(cur)
  }
  const watch = cur.rows

  const setWatch = useCallback((next) => {
    setHeld((h) => ({ ...h, rows: typeof next === 'function' ? next(h.rows) : next }))
  }, [])

  useEffect(() => {
    if (!owner || watch !== null) return
    let alive = true
    loadSeed()
      .then((rows) => {
        if (!alive || !rows.length) return
        setHeld((h) => (h.owner === owner && h.rows === null ? { ...h, rows } : h))
      })
      // A seed that fails leaves the list unsaved rather than empty, so the
      // next open tries again instead of inheriting a blank list forever.
      .catch(() => {})
    return () => { alive = false }
  }, [owner, watch])

  useEffect(() => {
    if (owner && cur.owner === owner && watch !== null) saveWatchlist(owner, watch)
  }, [owner, cur.owner, watch])

  return { watch, setWatch }
}

/**
 * Whose watchlist is on screen, from who the server says is here.
 *
 * @param {{authed: boolean, user?: {id?: string}}} me
 * @param {boolean} loading   whether the server has not answered yet
 */
export function watchOwner(me, loading) {
  // An unreachable daemon, or one not yet answered, is not an answer: nobody
  // has said whether there is an account.
  if (loading || me?.unsure) return ''
  if (me?.authed) return me.user?.id ? `u:${me.user.id}` : ''
  return 'guest'
}

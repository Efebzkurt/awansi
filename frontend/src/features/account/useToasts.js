import { useCallback, useRef, useState } from 'react'

// How many toasts to keep. Enough to see a burst of fills, few enough that the
// stack never covers the ladder.
const MAX_TOASTS = 6
export const TOAST_MS = 6000

/**
 * The id a toast is held under. A toast with a `key` has the same id every time,
 * so a second one with that key takes the first one's place.
 */
export function toastId(t, now = Date.now()) {
  return t.key ? `key:${t.key}` : `${now}-${Math.random().toString(36).slice(2, 7)}`
}

/**
 * The stack once one toast is added: on top, and in place of any toast already
 * held under its id.
 *
 * In place rather than beside it is what lets one act be told in one box: a
 * stop being moved says it is working, then what happened, in the same toast,
 * instead of a working toast and an answer stacked on top of each other, three
 * deep after three quick drags.
 */
export function putToast(list, t, id, now = Date.now(), max = MAX_TOASTS) {
  return [{ ...t, id, at: now }, ...list.filter((x) => x.id !== id)].slice(0, max)
}

/**
 * The stack of toasts in the corner, and the ways of adding to it.
 *
 * Out of useAccount because none of it is about the account: it is how the
 * account's news is told, and the rule that one event is told once.
 */
export function useToasts() {
  const [toasts, setToasts] = useState([])
  // Each toast's removal, so one replaced in place gets its full time again
  // rather than vanishing on the schedule of the toast it replaced.
  const timers = useRef(new Map())

  const toast = useCallback((t) => {
    const id = toastId(t)
    setToasts((prev) => putToast(prev, t, id))
    // Everything goes, including refusals and the ones carrying a button.
    // Nothing here is the only record of anything, the order panel, the
    // positions and the ticket all say what is true a moment later, so a
    // toast that has to be clicked away is a chore, and a stack of them
    // covering the ladder is worse than the message was useful.
    clearTimeout(timers.current.get(id))
    timers.current.set(id, setTimeout(() => {
      timers.current.delete(id)
      setToasts((p) => p.filter((x) => x.id !== id))
    }, TOAST_MS))
    return id
  }, [])

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts((p) => p.filter((x) => x.id !== id))
  }, [])

  // Rewrite a toast that is still up, in place.
  const retoast = useCallback((id, t) => {
    setToasts((p) => p.map((x) => (x.id === id ? { ...x, ...t } : x)))
  }, [])

  // One event, one toast.
  //
  // Placing and cancelling are each confirmed twice: once by the reply to the
  // request, which is the venue's own answer relayed by the server, and once by
  // the private stream a moment later. Both are worth reacting to, the reply
  // is immediate, the frame arrives even for something done in another tab,
  // but a person who clicked once should be told once, so whichever gets here
  // first wins and the other is dropped.
  //
  // The window is short and the keys are per-order, so nothing is ever
  // permanently silenced; an order cancelled, replaced and cancelled again
  // still says so twice.
  const spoken = useRef(new Map())
  const announceOnce = useCallback((key, t) => {
    const now = Date.now()
    for (const [k, expires] of spoken.current) {
      if (expires <= now) spoken.current.delete(k)
    }
    if (spoken.current.has(key)) return
    spoken.current.set(key, now + 10000)
    toast(t)
  }, [toast])

  return { toasts, toast, dismiss, retoast, announceOnce }
}

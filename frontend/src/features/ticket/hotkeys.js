import { useCallback, useEffect, useRef, useState } from 'react'
import { TOOL_KEYS } from '../chart/lib/drawings.js'

/**
 * Whether a keystroke was aimed at somewhere text is being typed.
 *
 * Every handler bound to the window has to ask this. A listener on the window
 * hears the whole page, so a key pressed into a text box arrives here as well,
 * and the answer that a chart gives to Delete is not the answer a text box
 * gives. Retyping what a stop is worth and reaching for Delete to clear the old
 * figure took the stop off the order instead, which is the same key doing the
 * more destructive of its two jobs at the moment somebody was plainly doing the
 * other one.
 *
 * Read off the event's target rather than tracked as state: focus can move
 * without a keystroke, and a stale "is typing" flag fails in the direction where
 * a bare letter arms an order.
 */
export function typingInAField(e) {
  const el = e?.target
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable
}

/**
 * Whether the field the key landed in will take the letter.
 *
 * A narrower question than typingInAField, and the right one for the bare
 * letters that arm an order. The size box takes digits and strips everything
 * else on the way in, so L pressed into it types nothing, and did nothing at
 * all, because the guard above saw a field under the key and stood down. Sizing
 * an order and then arming it is one gesture, and it cost a click on the chart
 * in between purely to hand the keyboard back.
 *
 * Anything that can hold a letter still wins, because there the key is text: the
 * symbol picker takes an l. So does everything inside a dialog, numeric or not,
 * while one is open it is what the keyboard is talking to, and arming an order
 * behind a scrim is not what the key was reaching for.
 */
export function typingLetters(e) {
  if (!typingInAField(e)) return false
  const el = e.target
  if (el.isContentEditable || el.tagName !== 'INPUT') return true
  if (el.closest?.('[role="dialog"]')) return true
  const type = (el.type || '').toLowerCase()
  const mode = (el.inputMode || el.getAttribute('inputmode') || '').toLowerCase()
  return !(type === 'number' || type === 'range' || mode === 'numeric' || mode === 'decimal')
}

// Arming an entry: tap or hold.
//
// L or M arms an order and shows where it would go. What takes the side then
// depends on which one is armed, because the two orders are aimed differently:
//
//   * **M is a market order** and has no price to choose, it fills at whatever is
//     there. W and S take the side from the keyboard, and both hands stay put.
//   * **L is a limit order** and is entirely about the price. That price is wherever
//     the pointer is, so the side comes from the pointer too: left click long, right
//     click short. Reaching for W after aiming with the mouse means either moving the
//     hand that is doing the aiming or taking your eyes off the level, and the
//     click is already at the price, which is the part that has to be exact.
//
// The key was once held for the whole gesture, and that is still what a hold
// does. But holding a letter and clicking at the same moment is a gesture a
// laptop cannot make: Windows and macOS both suppress tap-to-click while a key
// is down, so on a touchpad the arm went up, the tap went nowhere, and the
// terminal said nothing at all, because nothing had been refused. Arming was
// silently reserved for people with a mouse.
//
// So a tap arms and stays armed, and a hold behaves as it always did. The
// difference is decided on the way up: a key released within HOLD_MS was a tap
// and the arm stays; anything longer was a hold and releasing it disarms.
//
// What a toggle costs is a state you cannot see from your hands, and that state
// decides whether the next click opens a position. Three things pay it back:
// the strip on the chart is drawn for exactly as long as the arm is live, the
// same key taps off again, and Escape always disarms. A sticky arm is also one
// shot, it fires once and is gone, so the dangerous state is never the one
// the terminal is left sitting in.
export const ARM_KEYS = { l: 'limit', m: 'market' }
export const SIDE_KEYS = { w: 'long', s: 'short' }

// Longer than this and the key was being held, so letting go disarms. It only
// has to be past a deliberate tap; a hold is at least as long as the click that
// follows it, which is a hand moving to a price on the chart.
const HOLD_MS = 250

/**
 * @param {(side: 'long'|'short', mode: 'limit'|'market', at?: number) => void} onFire
 * @param {boolean} enabled
 * @param {() => void} [onEscape]
 * @param {{current: boolean}} [marketPlanned] whether a market order is staged
 *   on the market being charted, which W and S send whether or not M is armed
 * @returns {{arm: {mode: 'limit'|'market', sticky: boolean} | null,
 *            fire: (side: 'long'|'short', mode: 'limit'|'market', at?: number) => void}}
 *   the current arm, and the way to fire one: the limit's price comes from a
 *   click on the chart, so the click has to come back through here for a sticky
 *   arm to know it has been spent.
 */
export function useArmedEntry(onFire, enabled = true, onEscape, marketPlanned) {
  const [arm, setArm] = useState(null)

  // Escape's other job, held in a ref so that naming it does not rebuild the
  // listeners on every render of the component that owns the plan.
  const escRef = useRef(onEscape)
  escRef.current = onEscape

  // The arm as the handlers see it: which mode, when the key went down, and
  // whether it is sticky. Held in a ref as well as in state because a keyup
  // arrives before React has re-rendered, and the decision it makes, tap or
  // hold, is about the keydown that has not been drawn yet.
  const live = useRef(null)
  // Tapping the armed key again disarms on the way down. Its keyup must not
  // then be read as a hold that ended.
  const cancelled = useRef(false)

  const disarm = useCallback(() => {
    live.current = null
    setArm(null)
  }, [])

  const engage = useCallback((next) => {
    live.current = next
    setArm({ mode: next.mode, sticky: next.sticky })
  }, [])

  /**
   * Send one, and spend the arm if it is a sticky one.
   *
   * `onFire` may answer false to say the click was not spent. That is the first
   * click of an entry, which arranges an order rather than sending one: the arm
   * has to survive it, because the second click on the same side is what sends
   * what the first one drew.
   */
  const fire = useCallback((side, mode, at) => {
    const spent = onFire(side, mode, at)
    if (spent === false) {
      // The click arranged an order rather than sending one, and what happens
      // next is a hand on the chart: dragging the target, then the stop, then
      // the click that sends. Holding a letter through all of that is a hold
      // nobody can keep, and letting go used to take the plan down with it.
      // So arranging makes the arm sticky whether it was tapped or held. L
      // taps it off again, and Escape still clears both.
      const cur = live.current
      if (cur && !cur.sticky) engage({ ...cur, sticky: true })
      return
    }
    // A held arm stays armed: the modifier is still down, and the second order
    // is one more click. A sticky one is put down, because nothing about the
    // hands says it is still there and the next click would be an order.
    if (live.current?.sticky) disarm()
  }, [onFire, disarm, engage])

  useEffect(() => {
    if (!enabled) return

    // Typing a symbol into the picker must not arm an order. Sizing one in the
    // box beside the chart must not stop it: hence the letter-aware guard rather
    // than typingInAField, which stood down for any field at all.
    const typing = typingLetters

    const onKeyDown = (e) => {
      // Escape before the typing guard. It types nothing, so a field holding
      // focus has no use for it, and behind the guard it did nothing at all
      // while focus sat in one, the market search, any text box, until a
      // click somewhere else handed the keyboard back: Escape that worked
      // late, or not at all.
      if (e.key === 'Escape') {
        // Both, and in this order, because they are two different things that
        // Escape has always claimed to do. Disarming is about the keyboard;
        // throwing the plan away is about the chart, and a plan can exist
        // without anything being armed: the right-click menu arranges one
        // outright. That is the case this used to miss. disarm() set arm to
        // null when it was already null, React saw the same value and did not
        // re-render, so the effect that clears a plan when the arm goes never
        // ran, and the lines stayed on the chart with no way off them but
        // sending them.
        // A press that put something away is claimed, so a full screen
        // chart does not also leave full screen on it. See useFullscreen.
        const armed = !!live.current
        disarm()
        if (escRef.current?.() || armed) e.preventDefault()
        return
      }
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key.toLowerCase()

      const mode = ARM_KEYS[k]
      if (mode) {
        e.preventDefault()
        // e.repeat fires while a key is held down, at the OS repeat rate. The
        // first press is the whole event.
        if (e.repeat) return
        const cur = live.current
        if (cur && cur.mode === mode && cur.sticky) {
          // The same key puts it down again, which is the way out that does not
          // need Escape or a hand on the mouse.
          cancelled.current = true
          disarm()
          return
        }
        cancelled.current = false
        engage({ mode, at: Date.now(), sticky: false })
        return
      }


      const side = SIDE_KEYS[k]
      if (side) {
        // Only while armed for a market order. Unarmed, W and S are free for whatever
        // else wants them later, and under L they are deliberately dead, because a
        // limit takes its price from the pointer and firing one from the keyboard
        // would mean sending an order to wherever the crosshair happened to be left.
        //
        // And while a market order is staged, armed or not. One staged from the
        // right-click menu arms nothing, and its strip says S sends it: the keys
        // did nothing, and there was no other way to send it. Found live on
        // DOGEUSDT.
        const cur = live.current
        if (cur?.mode !== 'market' && !marketPlanned?.current) return
        e.preventDefault()
        fire(side, 'market')
      }
    }

    const onKeyUp = (e) => {
      const mode = ARM_KEYS[e.key.toLowerCase()]
      if (!mode) return
      if (cancelled.current) {
        cancelled.current = false
        return
      }
      const cur = live.current
      if (!cur || cur.mode !== mode || cur.sticky) return
      if (Date.now() - cur.at >= HOLD_MS) disarm()
      // A tap. The arm stays up, and the strip on the chart is what says so.
      else engage({ ...cur, sticky: true })
    }

    // Losing focus while holding a key means the keyup never arrives, and the
    // terminal would sit armed until the next press. Alt-tabbing away disarms
    // either kind: a sticky arm is visible, but it is not visible on the window
    // the hands have moved to.
    const onBlur = () => disarm()

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [enabled, fire, disarm, engage, marketPlanned])

  return { arm, fire }
}

// Alt-key shortcuts for the drawing rail.
//
// Alt-something throughout, for two reasons. It is what TradingView binds, so the
// fingers of anyone who has marked up a chart before already know them; and every
// bare letter on this keyboard is spoken for by the order keys, where a mis-hit costs
// a great deal more than a mis-drawn line.
//
// Pressing the shortcut for the tool already in hand puts it down again, so the same
// key both picks up and cancels, and Escape always goes back to the cursor.
//
// Escape with a tool in hand claims the press, so a full screen chart stays
// full screen (see useFullscreen): it went back to the cursor and left full
// screen on the same press, and the second press found nothing left to undo
// (2026-12-07, a Fibonacci). With the cursor in hand the press is left for
// whatever else wants it.
export function useToolKeys(setTool, tool = 'cursor') {
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey) return
      if (typingInAField(e)) return

      if (e.key === 'Escape') {
        if (tool !== 'cursor') e.preventDefault()
        setTool('cursor')
        return
      }
      if (!e.altKey) return
      const id = TOOL_KEYS[e.key.toLowerCase()]
      if (!id) return
      e.preventDefault()
      setTool((cur) => (cur === id ? 'cursor' : id))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setTool, tool])
}

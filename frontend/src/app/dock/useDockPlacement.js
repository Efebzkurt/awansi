import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { WIDGETS, detach, fitsRow, gapAt, insertAt, moveTo, seamAt, stackOnto, stackable } from './dock.js'
import { restingGap } from './useDockRoom.js'

// How far the pointer has to travel off a tab before a press is a drag. Under
// it, a press on the tab is just a press.
const DRAG_PX = 4

// How far past a neighbour's middle the carried widget's edge has to go before
// the two trade places, and back again. Without it a hand resting on the line
// would trade them back and forth.
const SWAP_PAST = 8

// How long a widget let go of takes to slide into its place.
const SETTLE_MS = 160

// How far below the top of the row the pointer has to be before a widget
// carried over another goes into its column rather than trading places with
// it. The tabs are along the top, and a widget is picked up by its tab, so
// carrying it along the top of the row moves it, and carrying it down into
// another widget puts the two in one column. 80 leaves a hand that wanders off
// the tab while moving room to wander.
const STACK_BELOW = 80

// How much of a widget's width, at each side, means the gap on that side
// rather than its column, at any height. The widget on the far right has no
// seam past it, so its own right side is the only way to the end of the row;
// the middle half is left for above it and below it.
const SIDE_SHARE = 0.25

/**
 * The step a carried widget takes along the row, or null where it stays: past
 * the middle of the widget on its right with its right edge, it goes after
 * that one; past the middle of the one on its left with its left edge, before
 * it. The gap is counted the way moveTo counts it.
 *
 * The widget is where the pointer has carried it, `left` to `left + width`;
 * the others are where the row draws them.
 *
 * @param {string[]} ids the row, left to right
 * @param {{left: number, right: number}[]} rects where each is drawn
 * @param {string} id the carried widget
 * @param {number} left where its left edge has been carried to
 */
export function stepFor(ids, rects, id, left) {
  const i = ids.indexOf(id)
  if (i < 0) return null
  const right = left + (rects[i].right - rects[i].left)
  const mid = (r) => (r.left + r.right) / 2
  if (i + 1 < ids.length && right > mid(rects[i + 1]) + SWAP_PAST) return i + 2
  if (i > 0 && left < mid(rects[i - 1]) - SWAP_PAST) return i - 1
  return null
}

/**
 * The gap a carried widget goes to with the pointer in a seam of the row,
 * counted the way moveTo counts it, or null with the pointer over a widget or
 * off the row. The carried widget is left out of the row it is measured
 * against: it is drawn under the pointer, not in its place.
 *
 * @param {{ids: string[], rects: {left: number, right: number}[], box: {left: number, right: number, top: number, bottom: number}}} m the row as drawn
 */
export function seamGap(m, id, x, y) {
  const { ids, rects, box } = m
  if (y < box.top || y > box.bottom) return null
  const others = ids.map((w, i) => [w, rects[i]]).filter(([w]) => w !== id)
  const g = seamAt(others.map(([, r]) => r), x, box.left, box.right)
  if (g == null) return null
  return g < others.length ? ids.indexOf(others[g][0]) : ids.length
}

/**
 * Putting a widget somewhere in the row: moving one by its tab, or placing a
 * new one picked from the header's menu.
 *
 * A widget being moved is picked up and carried: the widget itself follows
 * the pointer, and the place it came from is left empty, drawn as an outline.
 * Once it is dragged halfway across a neighbour, the two trade places and the
 * empty place moves to its new spot, so the row is always the desk as it will
 * be. Letting go slides it into that place. Escape and the right button put
 * it back where it was, the row in the order it had when the drag began.
 *
 * The widget is carried with a transform on its own frame rather than by a
 * copy of it, so a chart goes on drawing while it moves, and nothing is
 * rendered on each step of the pointer: the row only re-renders when the
 * order changes.
 *
 * Carried down into another widget, below the row's top, it goes into that
 * one's column instead, one under the other: above it over its upper half,
 * below it over its lower half, see stackOnto. That is over its middle; near
 * its left or right side the pointer means the gap on that side, see
 * SIDE_SHARE. A widget picked up from a
 * column of several leaves it (detach) and is carried on its own from there;
 * let go where a column of its own would not fit, it goes back where it was.
 *
 * A new widget is not in the row yet, so the row makes room for it at the gap
 * under the pointer: an empty place its own width, drawn in the row (see
 * DockGhost), so the row is laid out the way it will be once it lands. Only
 * that one gap opens, and only while the pointer is on the row. The click
 * puts it there. Over another widget's body, the click puts it
 * in that one's column, and with no room for a column of its own
 * (`stackOnly`) that is the only place it can go. That click is the terminal's, not the chart's:
 * it is stopped at the window, before anything under the pointer hears it. A
 * chart that took it as the first half of an order would be the worst possible
 * way for this to fail.
 */
export function useDockPlacement({ dockRef, dock, setDock, locked = false, onLocked, onAdded }) {
  // The row as it is now, so a move put down with Escape can go back to the
  // order it started from.
  const dockNow = useRef(dock)
  dockNow.current = dock
  // Arranging the desk is part of the account, the way keeping a watchlist is:
  // with no account, a drag that gets going is put down and the reason given,
  // and a new widget never leaves the menu.
  const lockRef = useRef({ locked, onLocked })
  lockRef.current = { locked, onLocked }
  // Told which widget was just put on the desk, see App's widgetAdded.
  const addedRef = useRef(onAdded)
  addedRef.current = onAdded
  // { mode: 'move'|'add', id, x0, y0, x, y, started, gap, slot, origin, expect }
  // `slot` is the empty place a carried widget will land in; `origin` is the
  // row a move began on; `expect` is the order the last step asked for, until
  // the row is drawn in it.
  const [session, setSession] = useState(null)
  const live = useRef(null)
  // The carried frame: where on it the pointer took hold, and how far it has
  // been moved off its place in the row.
  const carry = useRef(null)

  const commit = useCallback((next) => {
    live.current = next
    setSession(next)
  }, [])

  const measure = useCallback(() => {
    const el = dockRef.current
    if (!el) return null
    // A column of several widgets is one place in the row, known by its top one.
    const cols = [...el.children].filter((c) => c.classList.contains('wf') || c.classList.contains('dock-col'))
    return { ids: cols.map((f) => f.dataset.widget), rects: cols.map((f) => f.getBoundingClientRect()), box: el.getBoundingClientRect() }
  }, [dockRef])

  // The widget the pointer is over, below the top of the row, that `id` would
  // join the column of, and whether above it or below it, by which half the
  // pointer is in; with the half it would take, to draw. Or null.
  const stackTarget = useCallback((id, x, y) => {
    const el = dockRef.current
    if (!el || !stackable(id)) return null
    const box = el.getBoundingClientRect()
    if (y < box.top + STACK_BELOW || y > box.bottom) return null
    // The seam between two widgets of a column: between them, and said as such.
    for (const g of el.querySelectorAll('.dock-col > .row-grip')) {
      const r = g.getBoundingClientRect()
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
      const up = g.previousElementSibling?.querySelector('.wf')?.dataset.widget
      const down = g.nextElementSibling?.querySelector('.wf')?.dataset.widget
      if (!up || !down || up === id || down === id || !stackable(up)) return null
      return {
        id: up, title: WIDGETS[up]?.title, where: 'below', between: WIDGETS[down]?.title,
        rect: { left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top },
      }
    }
    for (const f of el.querySelectorAll('.wf')) {
      const t = f.dataset.widget
      if (t === id || f.hasAttribute('data-carried')) continue
      const r = f.getBoundingClientRect()
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
      if (!stackable(t)) return null
      // Near a side, the gap beside it. See SIDE_SHARE.
      const side = (r.right - r.left) * SIDE_SHARE
      if (x < r.left + side || x > r.right - side) return null
      const half = (r.bottom - r.top) / 2
      const where = y < r.top + half ? 'above' : 'below'
      return {
        id: t, title: WIDGETS[t]?.title, where,
        rect: { left: r.left, top: where === 'above' ? r.top : r.top + half, width: r.right - r.left, height: half },
      }
    }
    return null
  }, [dockRef])

  // Whether a dock fits the row as it is drawn now. See fitsRow.
  const fitsNow = useCallback((d) => {
    const el = dockRef.current
    if (!el || !Array.isArray(d)) return true
    return fitsRow(d, el.clientWidth, restingGap(el))
  }, [dockRef])

  const frameOf = useCallback((id) => {
    const el = dockRef.current
    if (!el) return null
    return [...el.children].find((c) => c.classList.contains('wf') && c.dataset.widget === id) || null
  }, [dockRef])

  // Puts the carried frame under the pointer, and says where its place in the
  // row is. The frame's rect includes the move already on it, so that comes
  // off first: what is left is the place.
  const follow = useCallback(() => {
    const s = live.current
    const c = carry.current
    if (!s || !c) return null
    const el = frameOf(s.id)
    if (!el) return null
    const r = el.getBoundingClientRect()
    const slot = { left: r.left - c.tx, top: r.top - c.ty, width: r.width, height: r.height }
    c.tx = s.x - c.grabX - slot.left
    c.ty = s.y - c.grabY - slot.top
    el.style.transform = `translate(${c.tx}px, ${c.ty}px)`
    c.el = el
    return slot
  }, [frameOf])

  // Lets go of the carried frame: slid into its place, or straight back where
  // it is for a move put down with Escape.
  const release = useCallback((slide) => {
    const c = carry.current
    carry.current = null
    const el = c?.el
    if (!el) return
    const done = () => {
      el.style.transition = ''
      el.style.transform = ''
      el.removeAttribute('data-carried')
    }
    if (!slide) { done(); return }
    el.style.transition = `transform ${SETTLE_MS}ms ease-out`
    el.style.transform = 'translate(0px, 0px)'
    setTimeout(done, SETTLE_MS + 20)
  }, [])

  // One step along the row, if the carried widget has gone far enough for one.
  const stepAlong = useCallback(() => {
    const s = live.current
    const c = carry.current
    if (!s || !c) return
    const m = measure()
    if (!m) return
    // Until the last step is drawn the rects are the old order's.
    if (s.expect && m.ids.join() !== s.expect.join()) return
    // In a seam between two columns the pointer says the place: that gap, and
    // over its own empty place, where it is. Elsewhere it steps by its edges,
    // see stepFor.
    const gap = seamGap(m, s.id, s.x, s.y) ?? stepFor(m.ids, m.rects, s.id, s.x - c.grabX)
    const next = gap == null ? m.ids : moveTo(m.ids, s.id, gap)
    if (next === m.ids) {
      if (s.expect) live.current = { ...s, expect: null }
      return
    }
    live.current = { ...s, expect: next }
    setDock((d) => moveTo(d, s.id, gap))
  }, [measure, setDock])

  // The gap under the pointer for a new widget, or none when the pointer is
  // off the row. The empty place opened for it is not one of the columns
  // measured, and it sits between the two the gap is read off, past the
  // middle of the one before it and short of the middle of the one after, so
  // over it the answer is the gap it is already in.
  //
  // Over a widget's middle, its column, and the place opened in the row stays
  // where it is: closing it would slide the widget out from under the pointer
  // aiming at it. It goes when the pointer leaves the row.
  const aim = useCallback((id, x, y, stackOnly = false) => {
    const none = { gap: null, stack: null }
    const stack = stackTarget(id, x, y)
    if (stack) return { gap: live.current?.gap ?? null, stack }
    const m = measure()
    if (!m || stackOnly) return none
    const { box, rects } = m
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return none
    return { gap: gapAt(rects, x), stack: null }
  }, [measure, stackTarget])

  // `detach`: pressed on a widget in a column of several, so a drag takes it
  // out of the column first, see detach in dock.js.
  const startMove = useCallback((id, e, { detach: out = false } = {}) => {
    commit({
      mode: 'move', id, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
      started: false, gap: null, slot: null, origin: dockNow.current ?? null, expect: null,
      detach: out, detached: false, stack: null,
    })
  }, [commit])

  // `stackOnly`: no room for a column of its own, so it can only join one.
  const startAdd = useCallback((id, e, { stackOnly = false } = {}) => {
    if (lockRef.current.locked) {
      lockRef.current.onLocked?.()
      return
    }
    const x = e?.clientX ?? -1000
    const y = e?.clientY ?? -1000
    commit({ mode: 'add', id, x0: x, y0: y, x, y, started: true, gap: null, stack: null, stackOnly })
  }, [commit])

  const cancel = useCallback(() => {
    release(false)
    commit(null)
  }, [commit, release])

  // The row has been drawn in a new order: the carried frame's place moved
  // under it, so it is put back under the pointer before the screen shows the
  // jump, and the empty place is drawn where it now is. A fling can cross
  // more than one widget, so the next step is tried at once.
  const dockKey = Array.isArray(dock) ? JSON.stringify(dock) : ''
  useLayoutEffect(() => {
    const s = live.current
    if (!s || s.mode !== 'move' || !carry.current) return
    const slot = follow()
    if (slot) commit({ ...live.current, slot })
    stepAlong()
  }, [dockKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const active = session != null
  const started = Boolean(session?.started)

  useEffect(() => {
    if (!active) return undefined
    const onMove = (e) => {
      const s = live.current
      if (!s) return
      const go = s.started || Math.hypot(e.clientX - s.x0, e.clientY - s.y0) > DRAG_PX
      if (!go) return
      if (lockRef.current.locked) {
        commit(null)
        lockRef.current.onLocked?.()
        return
      }
      if (s.mode === 'add') {
        commit({ ...s, x: e.clientX, y: e.clientY, ...aim(s.id, e.clientX, e.clientY, s.stackOnly) })
        return
      }
      // A widget pulled out of its column: out first, and picked up once it is
      // drawn as a column of its own, on the next step of the pointer.
      if (s.detach) {
        live.current = { ...s, detach: false, detached: true, x: e.clientX, y: e.clientY }
        setDock((d) => detach(d, s.id))
        return
      }
      // Picked up: where on the frame the pointer took hold, so the frame
      // keeps that point under it rather than jumping to its corner. A widget
      // just out of a column was taken hold of where it was in the column,
      // so it hangs off the pointer by its own corner.
      const first = !s.started
      if (first) {
        const el = frameOf(s.id)
        if (!el) { if (!s.detached) commit(null); return }
        const r = el.getBoundingClientRect()
        const grab = s.detached ? { grabX: 24, grabY: 16 } : { grabX: s.x0 - r.left, grabY: s.y0 - r.top }
        carry.current = { el, ...grab, tx: 0, ty: 0 }
        el.setAttribute('data-carried', '')
      }
      // The ref first: a quick flick can send the button up before React has
      // drawn this move, and the release has to know the drag had started.
      live.current = { ...s, started: true, x: e.clientX, y: e.clientY }
      const slot = follow()
      // Over another widget's body it joins that one's column, and the row holds still under it.
      const stack = stackTarget(s.id, e.clientX, e.clientY)
      if (carry.current?.el) carry.current.el.toggleAttribute('data-stacking', Boolean(stack))
      live.current = { ...live.current, stack }
      const said = (t) => (t ? `${t.id} ${t.where} ${t.between ?? ''}` : '')
      if (first || said(stack) !== said(s.stack)) commit({ ...live.current, ...(first ? { slot } : {}) })
      if (!stack) stepAlong()
    }
    // A move is already where it was carried to, so the button coming up
    // only lets it settle into its place.
    const onUp = () => {
      const s = live.current
      if (!s || s.mode !== 'move') return
      if (s.started && s.stack) {
        // Into the column: the frame goes, so there is nothing to slide.
        release(false)
        setDock((d) => stackOnto(d, s.id, s.stack.id, s.stack.where))
        swallowNext(['mouseup', 'click'])
      } else if (s.started) {
        release(true)
        // Out of a column and on its own where there is no room for it: back
        // into the column it came from.
        if (s.detached && s.origin && !fitsNow(dockNow.current)) setDock(s.origin)
        swallowNext(['mouseup', 'click'])
      } else if (s.detached && s.origin) {
        // Pulled out and let go before it was carried as a column of its own,
        // as a quick flick does: it stays out, just after the column, where
        // there is room for it there, and goes back into the column where not.
        if (!fitsNow(detach(s.origin, s.id))) setDock(s.origin)
        swallowNext(['mouseup', 'click'])
      }
      commit(null)
    }
    // A new widget lands where it is clicked down, and nothing under it hears
    // the click.
    const onDown = (e) => {
      const s = live.current
      if (!s || s.mode !== 'add') return
      e.preventDefault()
      e.stopPropagation()
      if (e.button === 0) {
        const { gap, stack } = aim(s.id, e.clientX, e.clientY, s.stackOnly)
        if (stack) {
          setDock((d) => stackOnto(d, s.id, stack.id, stack.where))
          addedRef.current?.(s.id)
        } else if (gap != null) {
          setDock((d) => insertAt(d, s.id, gap))
          addedRef.current?.(s.id)
        }
      }
      swallowNext(['mousedown', 'pointerup', 'mouseup', 'click', 'contextmenu'])
      commit(null)
    }
    // Back to the order the move began on, and the frame straight back into
    // its place there.
    const putDown = () => {
      const s = live.current
      if (s?.mode === 'move' && (s.started || s.detached) && s.origin) setDock(s.origin)
      release(false)
      commit(null)
    }
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      putDown()
    }
    const onMenu = (e) => {
      e.preventDefault()
      putDown()
    }
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('contextmenu', onMenu, true)
    return () => {
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('contextmenu', onMenu, true)
    }
  }, [active, aim, commit, fitsNow, follow, frameOf, release, setDock, stackTarget, stepAlong])

  // Nothing left carried if the component goes while a widget is held.
  useEffect(() => () => release(false), [release])

  // No text is selected while a widget is carried, and the cursor says what
  // the pointer is holding.
  useEffect(() => {
    const body = document.body
    if (!started) return undefined
    body.classList.add('dock-placing')
    return () => body.classList.remove('dock-placing')
  }, [started])

  return { session, startMove, startAdd, cancel }
}

// The rest of a press that has already been dealt with, stopped at the window
// so the chart under it never sees half a click. Each listener takes one event
// and goes; whatever the browser does not send is cleared shortly after.
function swallowNext(types) {
  const offs = types.map((type) => {
    const stop = (e) => {
      e.preventDefault()
      e.stopPropagation()
      window.removeEventListener(type, stop, true)
    }
    window.addEventListener(type, stop, true)
    return () => window.removeEventListener(type, stop, true)
  })
  setTimeout(() => offs.forEach((off) => off()), 400)
}

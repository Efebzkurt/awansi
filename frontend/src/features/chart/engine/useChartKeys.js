// The keys the chart answers to while something on it is selected or in the
// hand: Escape lets go, Delete throws away.
//
// Moved whole out of Chart.jsx, in the order the effects ran there. Each one
// adds its own window listener, and which state it checks is what keeps two of
// them from both acting on one keypress.

import { useEffect, useRef } from 'react'
import { typingInAField } from '../../ticket/hotkeys'
import { escapeDiscards } from '../../ticket/levels.js'
import { NUDGE_DIR, NUDGE_FAR_PX, NUDGE_PX, movedPx, pastedCopy } from '../lib/drawings.js'

export function useChartKeys({
  drag, position, pending, pickedId, pickedInd, cross, selected, pickedLevel,
  levelDrag, entryDrag, menu, gearMenu, sizing, resize, aiming,
  setCross, setPickedId, setPickedInd, setSelected, setPickedLevel,
  setLevelDrag, setEntryDrag,
  cancelDrawing, onRemoveDrawing, onIndicatorOff, onDropLevel, onCancelOrder,
  onDiscardPosition, onDiscardLevels,
  active, map, drawings, showDrawings, onAddDrawing, onCopyDrawing, copiedDrawing,
  onUpdateDrawing,
}) {
  // The arrow keys carry the picked drawing, a pixel a press, ten with Shift.
  //
  // Only on the chart pressed last, for the reason copy and paste are: a line
  // shared across three charts of a pair would otherwise move three times.
  // Not with a modifier other than Shift, which the page and the watchlist
  // keep for their own, and not mid drag, where the mouse has the line.
  //
  // A key held down is one step for Ctrl+Z, the way a drag is: the repeats
  // carry the gesture the first press started, so undo puts the line back
  // where the key went down rather than a pixel short of where it came up.
  const nudge = useRef(null)
  useEffect(() => {
    if (!active || !showDrawings || !pickedId || !onUpdateDrawing) return undefined
    const onKey = (e) => {
      const dir = NUDGE_DIR[e.key]
      if (!dir || e.ctrlKey || e.metaKey || e.altKey || typingInAField(e)) return
      if (pending || drag.current) return
      const d = drawings.find((x) => x.id === pickedId)
      if (!d) return
      e.preventDefault()
      if (!e.repeat || nudge.current?.id !== d.id) nudge.current = { zone: 'nudge', id: d.id }
      const px = e.shiftKey ? NUDGE_FAR_PX : NUDGE_PX
      onUpdateDrawing(movedPx(d, map, dir[0] * px, dir[1] * px), nudge.current)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, showDrawings, pickedId, pending, drag, drawings, map, onUpdateDrawing])

  // Ctrl+C takes the picked drawing, Ctrl+V puts a copy of it down.
  //
  // Only on the chart that was pressed last. Every chart has these keys on the
  // window, and three charts of one pair would each paste a copy of one line.
  // Pressing a drawing to pick it makes its chart that one, so a copy and a
  // paste with nothing between them land where the line was; a press on
  // another chart of the pair first pastes it there instead.
  //
  // The copy comes out picked, and the next copy is taken from it, so Ctrl+V
  // held down lays a ladder of them, each a step on from the last.
  useEffect(() => {
    if (!active || !showDrawings || !onAddDrawing || !onCopyDrawing) return undefined
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || typingInAField(e)) return
      const k = e.key.toLowerCase()
      if (k === 'c') {
        const d = pickedId && drawings.find((x) => x.id === pickedId)
        // Nothing picked, nothing taken, and the key is left to the page, so
        // text selected somewhere else still copies.
        if (!d) return
        e.preventDefault()
        onCopyDrawing(d)
        return
      }
      if (k !== 'v' || pending) return
      const held = copiedDrawing?.()
      if (!held) return
      e.preventDefault()
      const copy = pastedCopy(held, map)
      onAddDrawing(copy)
      onCopyDrawing(copy)
      setPickedInd(null)
      setPickedId(copy.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, showDrawings, pickedId, pending, drawings, map,
      onAddDrawing, onCopyDrawing, copiedDrawing, setPickedId, setPickedInd])

  // Escape lets go, Delete throws away, the same two keys the position uses, on
  // whichever of the two is currently selected.
  useEffect(() => {
    if (!pickedId && !pending && !pickedInd) return
    const onKey = (e) => {
      if (typingInAField(e)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (pending) cancelDrawing()
        else if (cross) { setCross(null); setPickedInd(null) }
        else if (pickedInd) setPickedInd(null)
        else setPickedId(null)
        return
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return

      // An indicator is switched off rather than thrown away. Its period and its colour
      // stay in the panel where you left them, so turning it back on gives you the line
      // you had rather than the one it shipped with.
      if (pickedInd) {
        e.preventDefault()
        onIndicatorOff?.(pickedInd)
        setPickedInd(null)
        return
      }
      if (pickedId) {
        e.preventDefault()
        onRemoveDrawing?.(pickedId)
        setPickedId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickedId, pickedInd, pending, cross, onRemoveDrawing, onIndicatorOff, cancelDrawing,
      setCross, setPickedId, setPickedInd])

  // Delete throws the selected position away, Escape just lets go of it. Both are
  // what the keys already mean everywhere else, so neither needs to be discoverable.
  //
  // Thrown away, not closed: nothing reaches the trade log from here. Delete means
  // "I never took this", and the way to record a trade you did take is the ticket's
  // close button.
  useEffect(() => {
    if (!selected && !pickedLevel) return
    const onKey = (e) => {
      // Not while a figure is being retyped. The box that opens on a level is a
      // text box: Delete in it clears a digit, and Delete out here takes the
      // level off the order. Same key, and only the focus says which was meant.
      if (typingInAField(e)) return
      // A line in the hand owns Escape, see the effect below this one.
      // Running both would abort the drag and let go of the level in the same
      // keypress, and the level is the thing still being worked on.
      if (e.key === 'Escape') {
        if (levelDrag || entryDrag) return
        e.preventDefault()
        setSelected(false)
        setPickedLevel(null)
        return
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      e.preventDefault()
      // A picked level is the smaller thing, and the smaller thing wins: Delete
      // on a stop takes the stop off and leaves everything else exactly as it
      // was. Neither level is compulsory, an entry with a target and no stop
      // is a position somebody meant to hold, and this is how they say so.
      // The entry is picked the same way the other two are, and Delete on it
      // means what Delete on an entry has always meant, the order comes off
      // the book, or the protection comes off the position, so it falls
      // through to the two cases below rather than asking for a level named
      // "entry" to be dropped, which is not a thing that exists.
      if (pickedLevel === 'tp' || pickedLevel === 'sl') {
        onDropLevel?.(pickedLevel)
        setPickedLevel(null)
        return
      }
      // An order that has not filled is cancelled, which is what Delete means
      // on every other resting thing here. A filled position has no such key,
      // it is closed at market or it is not closed at all, so there the key
      // keeps what it meant: the protection comes off and the position stays.
      if (position?.pending && onCancelOrder) {
        onCancelOrder()
        setSelected(false)
        return
      }
      onDiscardPosition()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, pickedLevel, levelDrag, entryDrag,
      position, onCancelOrder, onDiscardPosition, onDropLevel, setSelected, setPickedLevel])

  // Escape puts a line back.
  //
  // A drag is the one gesture on this chart that can be regretted halfway
  // through. The hand is on a stop, the price under it is wrong, and until now
  // the only ways out were to drop it somewhere and drag it back, two orders
  // for a change of mind, or to drop it and reach for an undo that does not
  // exist, because there is no undo on an instruction an exchange has already
  // taken.
  //
  // Nothing is sent, because sending is what letting go does and this is the
  // gesture ending without letting go. The line is drawn from levelDrag while
  // it is being carried and from the position once it is not, so clearing that
  // state is the whole of putting it back: it returns to the price the venue
  // still has, which is where it never stopped being.
  useEffect(() => {
    if (!levelDrag && !entryDrag) return
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setLevelDrag(null)
      setEntryDrag(null)
      // The mouseup still to come reads this for what was being dragged and
      // what to do about it. Cleared, the release is a click on nothing, which
      // is what the gesture has been turned into.
      drag.current = null
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [levelDrag, entryDrag, drag, setLevelDrag, setEntryDrag])

  // Escape throws away a target or a stop added from the gear and not sent,
  // the same key that throws away a staged order. Not while anything else owns
  // Escape: an open menu closes, a line in the hand goes back, a figure being
  // retyped stops being retyped, a question about the order is answered no, and
  // only the next Escape reaches this.
  useEffect(() => {
    if (!onDiscardLevels || !escapeDiscards(position)) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape' || typingInAField(e)) return
      const busy = { menu, gearMenu, levelDrag, entryDrag, sizing, resize, aiming }
      if (!escapeDiscards(position, busy)) return
      e.preventDefault()
      onDiscardLevels()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [position, onDiscardLevels, menu, gearMenu, levelDrag, entryDrag, sizing, resize, aiming])
}

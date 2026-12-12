// What each chart is set to draw, and what the whole window is set to look like.
//
// Two maps, both keyed by the pane's place in the layout rather than by its id.
// Ids are handed out by a counter that starts again on every load, and React in
// development runs the initialiser twice, so the first pane is `p1` on one
// load and `p2` on the next, and settings stored under an id came back on the
// wrong chart or on none. The slot is what the reader means anyway: the top left
// chart keeps the top left chart's indicators.
//
// Both are aimed at the active pane, which is the chart the rail is pointed at
// and the same one a keystroke would draw on. Two charts side by side in two
// palettes is the reason somebody splits the window in the first place.

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  HIDDEN_PANES_KEY, IND_PANES_KEY, PAL_PANES_KEY,
  loadHiddenLevels, loadIndByPane, loadIndSeed, loadPaneColours, savePrefs, slotClosed, slotsSwapped,
} from './paneprefs.js'

// One empty set for every chart with nothing hidden, so a chart's set only
// changes identity when something on it was actually pressed.
const NONE_HIDDEN = new Set()
import { applyPalette, loadPalette } from './theme.js'

export function usePanePrefs(activeSlot) {
  // What a pane starts from: the old single set, which is now a seed rather
  // than the live state. Read once, nothing writes this key any more, so a
  // window that has never split still opens on the settings it was left with.
  const [indSeed] = useState(loadIndSeed)
  // And the live sets, one per pane.
  const [indByPane, setIndByPane] = useState(loadIndByPane)
  useEffect(() => { savePrefs(IND_PANES_KEY, indByPane) }, [indByPane])

  // The chart's colours, per chart. `colours` is the stored one, what a pane
  // that has never been recoloured draws in, and what the window's own chrome is
  // set from.
  const [colours, setColours] = useState(loadPalette)
  const [coloursByPane, setColoursByPane] = useState(loadPaneColours)
  useEffect(() => { savePrefs(PAL_PANES_KEY, coloursByPane) }, [coloursByPane])

  // A pane with no entry of its own draws the seed. Not copied into the map on
  // first render: an untouched pane has made no choices, and writing the seed
  // into it would freeze today's defaults into every layout ever opened.
  const indicatorsFor = useCallback(
    (slot) => indByPane[slot] || indSeed,
    [indByPane, indSeed],
  )

  const setPaneIndicators = useCallback((slot, next) => {
    if (slot == null || slot < 0) return
    setIndByPane((cur) => ({ ...cur, [slot]: next }))
  }, [])

  /**
   * Change one setting on one indicator, on one pane.
   *
   * The general form of turnIndicatorOff below, which is one particular patch.
   */
  const patchIndicator = useCallback((slot, key, patch) => {
    setIndByPane((cur) => {
      const set = cur[slot] || indSeed
      if (!set[key]) return cur
      return { ...cur, [slot]: { ...set, [key]: { ...set[key], ...patch } } }
    })
  }, [indSeed])

  // Delete on a selected indicator line switches it off rather than resetting it, so
  // its period and colour survive to be switched back on. On that pane only: the
  // line you pressed Delete on is the one that goes.
  const turnIndicatorOff = useCallback(
    (slot, key) => patchIndicator(slot, key, { on: false }),
    [patchIndicator],
  )

  const coloursFor = useCallback(
    (slot) => coloursByPane[slot] || colours,
    [coloursByPane, colours],
  )

  // Writing into T is a side effect, so it happens here rather than in the setter,
  // an updater that painted the window would run twice under StrictMode and once more
  // for every render React decided to throw away.
  //
  // The window's chrome takes the active pane's colours: the ticket, the ladder
  // and the axes around a chart belong to whichever one is being worked on, and
  // each canvas paints in its own regardless. Applied rather than stored,
  // clicking between two panes is not a change to what a new pane starts from.
  const activeColours = coloursFor(activeSlot)
  useEffect(() => { applyPalette(activeColours) }, [activeColours])

  // A patch is applied exactly as given. The border used to follow the body colour it
  // outlines, which was wrong twice over: it threw away a border you had chosen, and it
  // made "change the green" a change to two things when you asked for one.
  //
  // To any set of panes, by slot: the theme panel can set one chart that is
  // not the active one, or every chart on screen at once.
  const changeColoursAt = useCallback((slots, patch) => {
    const valid = slots.filter((s) => s != null && s >= 0)
    if (!valid.length) return
    setColoursByPane((cur) => {
      const next = { ...cur }
      for (const s of valid) next[s] = { ...(cur[s] || colours), ...patch }
      return next
    })
  }, [colours])

  // The position's levels pressed off on each chart: the entry, the target or
  // the stop, by pill key. Stored as lists, handed to the chart as a Set.
  const [hiddenByPane, setHiddenByPane] = useState(loadHiddenLevels)
  useEffect(() => { savePrefs(HIDDEN_PANES_KEY, hiddenByPane) }, [hiddenByPane])
  const hiddenSets = useMemo(() => Object.fromEntries(
    Object.entries(hiddenByPane).map(([slot, keys]) => [slot, new Set(keys)]),
  ), [hiddenByPane])
  const hiddenLevelsFor = useCallback((slot) => hiddenSets[slot] || NONE_HIDDEN, [hiddenSets])

  // Takes a Set or an updater of one, the way a useState setter does, so the
  // chart's press handler works the same whether the set is its own or this.
  const setPaneHiddenLevels = useCallback((slot, next) => {
    if (slot == null || slot < 0) return
    setHiddenByPane((cur) => {
      const was = new Set(cur[slot] || [])
      const set = typeof next === 'function' ? next(was) : next
      const out = { ...cur }
      if (set?.size) out[slot] = [...set]
      else delete out[slot]
      return out
    })
  }, [])

  // A chart closed: each chart after it moves up a place, and its indicators,
  // colours and hidden levels move with it. See slotClosed.
  const closeSlot = useCallback((closed) => {
    if (closed == null || closed < 0) return
    setIndByPane((cur) => slotClosed(cur, closed))
    setColoursByPane((cur) => slotClosed(cur, closed))
    setHiddenByPane((cur) => slotClosed(cur, closed))
  }, [])

  // Two charts traded places: each one's indicators, colours and hidden
  // levels go with it. See slotsSwapped.
  const swapSlots = useCallback((a, b) => {
    if (a == null || b == null || a < 0 || b < 0 || a === b) return
    setIndByPane((cur) => slotsSwapped(cur, a, b))
    setColoursByPane((cur) => slotsSwapped(cur, a, b))
    setHiddenByPane((cur) => slotsSwapped(cur, a, b))
  }, [])

  return {
    indByPane, setIndByPane, indicatorsFor, setPaneIndicators, turnIndicatorOff, patchIndicator,
    colours, setColours, coloursByPane, setColoursByPane,
    coloursFor, activeColours, changeColoursAt, closeSlot, swapSlots,
    hiddenByPane, setHiddenByPane, hiddenLevelsFor, setPaneHiddenLevels,
  }
}

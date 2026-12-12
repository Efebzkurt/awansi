// What has been drawn on the charts, and the tool that draws it.
//
// Drawings outlive the tab. They are work, a level you found once and want to
// still be there tomorrow, unlike the series, which the server can always send
// again, so this is the one piece of chart state that is written to disk on
// every change rather than reconstructed.
//
// Keyed by symbol, the same way positions are, because a line you drew on
// BTCUSDT means nothing on ETHUSDT. The tool is not: it is one hand on one
// window, so switching charts leaves you holding whatever you picked up.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  loadDrawings, loadToolStyles, saveDrawings, saveToolStyles, slotClosedIn, slotsSwappedIn, styleOf,
} from './drawings.js'
import { isRangeTf } from './rangespan.js'
import { typingInAField } from '../../ticket/hotkeys'

// The empty list, shared, so a symbol with nothing on it does not hand back a
// new array on every render and repaint every chart that reads it.
const NONE = []
// The style of a tool nothing has been restyled with, shared for the same reason.
const PLAIN = {}

/**
 * The most drawings one market keeps.
 *
 * Every chart of a market paints and hit tests all of them, and they share
 * the browser's few megabytes of local storage with everything else the
 * terminal keeps there. Past that a save fails without a word and the newest
 * work is gone on reload, which is worse than being told no when drawing it.
 * Counted per market because that is what a chart shows. A list already
 * longer, saved before there was a limit, is kept whole; only new ones stop.
 */
export const MAX_DRAWINGS = 500

/**
 * How many steps Ctrl+Z can go back.
 *
 * Each step is the whole map of drawings as it stood, but the lists in it are
 * the same arrays the state already holds, so a step costs a pointer per
 * market rather than a copy of every line.
 */
export const UNDO_STEPS = 100

// The platform's command modifier: Ctrl on Windows and Linux, Cmd on a Mac.
// Either is taken on both, the way a browser takes them.
const command = (e) => e.ctrlKey || e.metaKey

/**
 * Whether a chart is drawn in time or in range bars.
 *
 * Time charts and range charts keep separate drawings. An anchor is a time
 * and a price on both, but a range chart spaces its bars by price travelled,
 * so a trend line drawn across a day of 1h candles comes out bent through a
 * range chart's quiet stretches and crowded through its fast ones.
 *
 * Read off the series on screen before the pane's timeframe. The timeframe
 * changes the moment it is clicked and the series only when the new one
 * arrives; filtering by the timeframe would paint the range chart's lines
 * over the time chart's candles for that gap, which is the blink this file
 * once had between two timeframes.
 */
export const chartKind = (series, tf) => (
  series ? (series.step === 0 ? 'range' : 'time') : (isRangeTf(tf) ? 'range' : 'time')
)

/**
 * `onFull` is told when a drawing is refused because its market already has
 * MAX_DRAWINGS; the terminal says so in a toast.
 */
export function useDrawings({ onFull } = {}) {
  const [tool, setTool] = useState('cursor')
  const [magnet, setMagnet] = useState(false)
  const [showDrawings, setShowDrawings] = useState(true)
  // What happens to the *next* drawing, not to the ones already made.
  //
  // 'own' by default, which is the indicators' rule and for the indicators'
  // reason: turning one on lights the pane you turned it on in and no others,
  // because three charts of one symbol open at three resolutions are three
  // different questions and the marks that answer the fast one are clutter on
  // the slow one. A mark belongs to the chart it was made on until somebody
  // says otherwise.
  //
  // 'all' is the older behaviour and still the right answer for a level rather
  // than a note: an anchor is a time and a price, so a line found on the 5m is
  // the same line on the 1m and on a range chart, and drawing it once is the
  // point. It is a switch away.
  //
  // A setting on the way in rather than a filter on the way out, and that is
  // the whole design: flipping this must not reach back and change what is
  // already on the charts. Somebody who has drawn forty levels across a week
  // and then tries the switch is owed those forty levels exactly where they
  // left them, so each drawing carries its own answer, decided when it was
  // made, and the switch only ever decides the next one.
  const [drawScope, setDrawScope] = useState('own')
  const [drawingsBySym, setDrawingsBySym] = useState(loadDrawings)

  useEffect(() => { saveDrawings(drawingsBySym) }, [drawingsBySym])

  // The drawings as of the last change, ahead of the render that shows it.
  //
  // Every change is worked out from this rather than in a state updater, so
  // the undo history can be written beside it: changes made in one tick, the
  // anchored VWAPs cleared one by one in a loop, each start from the one
  // before and leave a step of their own, where reading the rendered state
  // would start them all from the same place.
  const latest = useRef(drawingsBySym)
  // What Ctrl+Z goes back to and what Ctrl+Shift+Z goes forward to again,
  // the nearest last in both.
  const past = useRef([])
  const future = useRef([])
  // What the last change was part of. A drag is a mousemove at a time, each a
  // change of its own, and undoing one should put the line back where it was
  // picked up rather than a pixel short of where it was let go, so changes
  // that carry the same key are one step. See updateDrawing for the keys.
  const lastKey = useRef(null)

  const apply = useCallback((change, key = null) => {
    const prev = latest.current
    const next = change(prev)
    if (next === prev) return
    if (key == null || key !== lastKey.current) {
      past.current = [...past.current, prev].slice(-UNDO_STEPS)
    }
    future.current = []
    lastKey.current = key
    latest.current = next
    setDrawingsBySym(next)
  }, [])

  // One step back, or forward again. Either ends whatever was being carried
  // on, so the next drag is a step of its own even on the same line.
  const step = useCallback((from, to) => {
    if (!from.current.length) return false
    const back = from.current[from.current.length - 1]
    from.current = from.current.slice(0, -1)
    to.current = [...to.current, latest.current]
    lastKey.current = null
    latest.current = back
    setDrawingsBySym(back)
    return true
  }, [])
  const undo = useCallback(() => step(past, future), [step])
  const redo = useCallback(() => step(future, past), [step])

  // The colour and thickness each tool last gave a drawing. A line turned
  // yellow says how the next line should look too: picking the tool up again
  // and getting white back means restyling every line one at a time. Learned
  // from a change to a drawing's style, never from a move, and a reset to the
  // defaults is a change like any other, so the next one comes out plain.
  const [toolStyles, setToolStyles] = useState(loadToolStyles)
  useEffect(() => { saveToolStyles(toolStyles) }, [toolStyles])
  /**
   * Keep one drawing.
   *
   * `slot` is the place in the layout of the pane it was drawn on, the same
   * key the per-pane indicators use, and it is written onto the drawing only
   * when the rail says this one belongs to its own chart. A drawing with no
   * `slot` is a drawing that shows everywhere.
   *
   * The slot and not the timeframe. It was the timeframe once, which made a
   * line drawn on the 1h vanish when that same chart went to the 4h, and flash
   * over the 4h candles for a frame on the way back, because the list moved
   * with the timeframe before the series did. The chart is the pane; its
   * resolution is something you change while looking at the same work.
   *
   * `kind` is written whatever the rail says, see chartKind: a line shared
   * across every chart of the pair is still shared only across the time
   * charts, or only across the range ones.
   *
   * It comes out in its tool's last style unless it already has one, which
   * the chart gives it while it is still being dragged out; see toolStyle.
   */
  const full = useRef(onFull)
  full.current = onFull

  const addDrawing = useCallback((symbol, d, slot, kind) => {
    if ((latest.current[symbol]?.length || 0) >= MAX_DRAWINGS) {
      full.current?.(symbol)
      return
    }
    const styled = { ...toolStyles[d.tool], ...d }
    const kinded = kind ? { ...styled, kind } : styled
    const kept = drawScope === 'own' && slot != null ? { ...kinded, slot } : kinded
    apply((prev) => ({ ...prev, [symbol]: [...(prev[symbol] || []), kept] }))
  }, [apply, drawScope, toolStyles])

  /**
   * Change one drawing.
   *
   * `gesture` is what the change is part of, for the undo history: the chart
   * passes the drag it came from, so a line carried across the chart is one
   * step back and not one per mousemove. Without one, changes to the same
   * drawing in a row are one step, which is what the line settings need: a
   * hue dragged round the picker is a hundred changes and one decision.
   */
  const updateDrawing = useCallback((symbol, d, gesture) => {
    const old = (latest.current[symbol] || NONE).find((x) => x.id === d.id)
    if (old && (old.colour !== d.colour || old.width !== d.width || old.priceTag !== d.priceTag)) {
      setToolStyles((s) => ({ ...s, [d.tool]: styleOf(d) }))
    }
    apply((prev) => ({
      ...prev,
      [symbol]: (prev[symbol] || []).map((x) => (x.id === d.id ? d : x)),
    }), gesture ?? `restyle ${symbol} ${d.id}`)
  }, [apply])

  /**
   * Take one drawing off, from every chart or from this one.
   *
   * The switch reaches removal as well as creation, because it is the same
   * question both times: does what I am doing apply to every chart of this pair
   * or to the one in front of me. A shared drawing removed while the rail says
   * one chart is not thrown away, it is marked as gone from this pane and
   * stays on the others, which is what somebody clearing one chart of its
   * clutter means and not what they would mean on the chart beside it.
   *
   * `off` rather than splitting the drawing into copies: a copy per chart would
   * have to be made for charts that are not open, which is a list nobody has,
   * and the first drag of any one of them would silently stop moving the rest.
   * One drawing, and a note of where it is not drawn.
   *
   * With the rail on every chart, or on a drawing that already belongs to one,
   * removal is removal.
   */
  const removeDrawing = useCallback((symbol, id, slot) => {
    apply((prev) => {
      const list = prev[symbol] || NONE
      const d = list.find((x) => x.id === id)
      if (!d) return prev
      if (drawScope === 'own' && d.slot == null && slot != null) {
        const off = [...(d.offSlots || []), slot]
        return { ...prev, [symbol]: list.map((x) => (x.id === id ? { ...x, offSlots: off } : x)) }
      }
      return { ...prev, [symbol]: list.filter((x) => x.id !== id) }
    })
  }, [apply, drawScope])

  /**
   * Give every drawing of one tool on a market the fields `fields` of `from`.
   *
   * Asked after one drawing's style changes: a horizontal made thick is
   * usually all of them wanted thick. Every chart of the pair, every
   * timeframe, time and range alike, since the question is about the pair's
   * lines and not the chart in front of you. Only the fields that changed,
   * so a thickness applied does not recolour lines that were coloured on
   * purpose. One step for Ctrl+Z, however many lines it reached.
   */
  const restyleAll = useCallback((symbol, from, fields) => {
    if (!fields?.length) return
    const patch = Object.fromEntries(fields.map((f) => [f, from[f]]))
    setToolStyles((s) => ({ ...s, [from.tool]: styleOf(from) }))
    apply((prev) => {
      const list = prev[symbol] || NONE
      let changed = false
      const next = list.map((x) => {
        if (x.tool !== from.tool || fields.every((f) => x[f] === patch[f])) return x
        changed = true
        return { ...x, ...patch }
      })
      return changed ? { ...prev, [symbol]: next } : prev
    })
  }, [apply])

  /**
   * A chart closed: the drawings kept to the charts after it move up a place
   * with them. See drawingSlotClosed.
   *
   * Not a step for Ctrl+Z, and the steps already there are moved the same
   * way: the charts have moved, and a step written in the old places would
   * put each chart's lines back on its neighbour.
   */
  const closeSlot = useCallback((closed) => {
    if (closed == null || closed < 0) return
    const next = slotClosedIn(latest.current, closed)
    past.current = past.current.map((m) => slotClosedIn(m, closed))
    future.current = future.current.map((m) => slotClosedIn(m, closed))
    lastKey.current = null
    if (next === latest.current) return
    latest.current = next
    setDrawingsBySym(next)
  }, [])

  /**
   * Two charts traded places: the drawings kept to either go with it, and
   * the steps for Ctrl+Z are moved the same way, for the reason closeSlot
   * gives. See drawingSlotsSwapped.
   */
  const swapSlots = useCallback((a, b) => {
    if (a == null || b == null || a < 0 || b < 0 || a === b) return
    const next = slotsSwappedIn(latest.current, a, b)
    past.current = past.current.map((m) => slotsSwappedIn(m, a, b))
    future.current = future.current.map((m) => slotsSwappedIn(m, a, b))
    lastKey.current = null
    if (next === latest.current) return
    latest.current = next
    setDrawingsBySym(next)
  }, [])

  /**
   * How many drawings of `d`'s tool on the market would change if its fields
   * `fields` were given to all of them: the others, on every chart.
   */
  const othersLike = useCallback((symbol, d, fields) => (
    (latest.current[symbol] || NONE).filter((x) => x.id !== d.id && x.tool === d.tool
      && fields.some((f) => x[f] !== d[f])).length
  ), [])

  // Finishing a drawing puts the tool down again, so the next press on the chart pans
  // it rather than starting another line. Same on a cancel. Drawing a second fib is
  // one more click on the rail, or the Alt key, which never left your hand.
  const onToolDone = useCallback(() => setTool('cursor'), [])

  // Unasked. Whether to ask first is the caller's, in the terminal's own
  // dialog; see the clear on the rail in App.jsx.
  const clearDrawings = useCallback((symbol) => {
    apply((prev) => (prev[symbol]?.length ? { ...prev, [symbol]: [] } : prev))
  }, [apply])

  // What Ctrl+C took, and the market it was taken on. One for the window,
  // like the tool, so a line copied on one chart pastes onto another chart of
  // the same pair. Not the system clipboard: a drawing is not text, and the
  // browser asks permission before a page may read that back.
  const held = useRef(null)
  const copyDrawing = useCallback((symbol, d) => { held.current = { symbol, d } }, [])
  // What a paste on this market would put down. Nothing on another market: a
  // level is a price, and BTC's prices on an ETH chart are off the top of it.
  const copiedFor = useCallback((symbol) => (
    held.current?.symbol === symbol ? held.current.d : null
  ), [])

  // Ctrl+Z, and Ctrl+Shift+Z or Ctrl+Y to go forward again. On the window,
  // once, rather than on each chart: the history is one for every chart, the
  // way the rail is. Not while a figure is being typed, where the keys are the
  // field's own, and not while the drawings are hidden, where the change
  // undone could not be seen.
  useEffect(() => {
    if (!showDrawings) return undefined
    const onKey = (e) => {
      if (!command(e) || e.altKey || typingInAField(e)) return
      const k = e.key.toLowerCase()
      const back = k === 'z' && !e.shiftKey
      const on = (k === 'z' && e.shiftKey) || k === 'y'
      if (!back && !on) return
      if (back ? undo() : redo()) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showDrawings, undo, redo])

  /**
   * What one chart draws.
   *
   * Everything on the symbol that is not tied to another chart. Nothing here
   * reads the switch: what a drawing does was settled when it was made, so this
   * answers the same way whichever way the rail is set now.
   *
   * A function out of a memo rather than a useCallback, so the filtered lists
   * can be cached beside it. Every pane asks this on every render and the
   * canvas repaints when the array it was handed is a different one, so
   * filtering afresh each time would repaint three charts on every tick.
   */
  const drawingsOn = useMemo(() => {
    const cache = new Map()
    return (symbol, slot, kind) => {
      const all = drawingsBySym[symbol] || NONE
      if ((slot == null && !kind) || !all.length) return all
      const key = `${symbol}|${slot}|${kind}`
      if (cache.has(key)) return cache.get(key)
      // Three ways a drawing can be absent from a chart: it was made for
      // another one, it was taken off this one (see removeDrawing), or it was
      // made on the other kind of chart. One saved before kinds existed was
      // made on a time chart, which is all there was for most of that time.
      let out = all.filter((d) => (slot == null || d.slot == null || d.slot === slot)
        && !(slot != null && d.offSlots?.includes(slot))
        && (!kind || (d.kind || 'time') === kind))
      // The same array back where nothing was filtered out, and the shared
      // empty one where everything was. Both are what stops a repaint.
      if (out.length === all.length) out = all
      else if (!out.length) out = NONE
      cache.set(key, out)
      return out
    }
  }, [drawingsBySym])

  // The style the tool in hand draws in, for the chart to draw the drawing in
  // while it is still being dragged out, so it does not turn yellow on release.
  const toolStyle = toolStyles[tool] || PLAIN

  return {
    tool, setTool, magnet, setMagnet, showDrawings, setShowDrawings,
    drawScope, setDrawScope, toolStyle,
    drawingsBySym, drawingsOn,
    addDrawing, updateDrawing, removeDrawing, clearDrawings, onToolDone,
    undo, redo, copyDrawing, copiedFor, restyleAll, othersLike, closeSlot, swapSlots,
  }
}

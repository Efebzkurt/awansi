import { T } from './theme'
import { crisp } from './crisp.js'
import { bandStyle } from './vwap.js'
import { isRangeTf } from './rangespan.js'
import { fmt } from '../../../shared/lib/format.js'

// Chart drawings, the trend lines, fibs and boxes you put on the chart yourself.
//
// Three rules the whole file rests on:
//
// * **Anchors are (time, price). Never (x, y), and never a bar index.** Pixels move
//   the moment you pan, and a bar index means a different bar on a different
//   timeframe, index 400 of a 1m series is four hours from index 400 of a 15m one.
//   Time and price are the two things the market itself is stated in, so a line drawn
//   on the 1m is the same line on the 4h, and it stays put when the view moves.
// * **A drawing knows nothing about the chart.** Everything here takes a `map`: the
//   four functions that turn time and price into x and y and back, plus the plot
//   rectangle. That is the entire coupling, which is why the same code paints a
//   finished drawing and the rubber band of one being dragged out.
// * **Painting and hit-testing come from the same geometry.** Where a ray stops on
//   screen is computed once, in `extend`, and both the stroke and the click use it.
//   Two implementations of "where is this line" is how a chart ends up with drawings
//   you can see but cannot select.

// The set on offer, in rail order.
//
// Keys are all Alt-something, matching TradingView and, more to the point,
// staying clear of L, M, W and S, which arm and fire orders. A tool shortcut that
// could open a position instead would be a bad trade waiting to happen.
export const TOOLS = [
  { id: 'cursor', label: 'Cursor', points: 0, key: null },
  { id: 'trend', label: 'Trend Line', points: 2, key: 'alt+T' },
  { id: 'ray', label: 'Ray', points: 2, key: 'alt+R' },
  { id: 'hline', label: 'Horizontal Line', points: 1, key: 'alt+H' },
  // One point, and the direction is not a choice. A horizontal ray is a level
  // that starts where something happened, the high of the day, the open of a
  // session, and it runs forward from there, because a level drawn back over
  // the bars before the one that made it says that price mattered before it
  // existed, which is a claim nobody means to make. The same reasoning stands a
  // vertical ray up: it marks a moment, and what is worth looking at from a
  // moment is the price above it.
  //
  // Both took a second click for the direction, which is a click spent on the
  // one thing about them that was never in question.
  { id: 'hray', label: 'Horizontal Ray', points: 1, key: 'alt+L' },
  { id: 'vline', label: 'Vertical Line', points: 1, key: 'alt+V' },
  { id: 'vray', label: 'Vertical Ray', points: 1, key: 'alt+K' },
  { id: 'fib', label: 'Fib Retracement', points: 2, key: 'alt+F' },
  { id: 'rect', label: 'Rectangle', points: 2, key: 'alt+B' },
  { id: 'measure', label: 'Measure', points: 2, key: 'alt+E' },
  // One point, a moment, and the line is the average price actually paid
  // from that bar on, from the venue's own turnover. The one drawing that
  // is computed rather than placed; see `avwap` on the map in Chart.jsx.
  //
  // Off the rail. It is read as an indicator and looked for among them, so
  // it is offered in the indicators dialog, whose row arms this tool; see
  // `arms` in catalogue.js. Placed, it is still a drawing: as many anchors
  // as you like, dragged to move, Delete to remove, and Alt+A still arms it.
  { id: 'avwap', label: 'Anchored VWAP', points: 1, key: 'alt+A', rail: false },
]

export const TOOL_KEYS = Object.fromEntries(
  TOOLS.filter((t) => t.key).map((t) => [t.key.split('+')[1].toLowerCase(), t.id]),
)

export function toolPoints(id) {
  return TOOLS.find((t) => t.id === id)?.points ?? 0
}

/**
 * The drawings that carry a colour of their own, `colour` on the drawing.
 *
 * Not the fib, whose levels are each in the colour a fib is read by; not the
 * measure, which is coloured by which way it was dragged; and not the anchored
 * VWAP, which shares one style with every other anchored VWAP, set in its gear.
 * Every drawing carries a thickness, `width`, except the anchored VWAP, for the
 * same reason.
 */
export const STYLED = new Set(['trend', 'ray', 'hray', 'vray', 'hline', 'vline', 'rect'])

// The drawings that put their price on the price scale, and so have a switch
// for it in their settings. The anchored VWAP puts its own there too, switched
// in its gear rather than per drawing.
export const TAGGED = new Set(['hline', 'hray'])

// Whether a drawing's price is on the scale. On unless switched off, so a
// drawing saved before there was a switch keeps its tag.
export const tagShown = (d) => d?.priceTag !== false

/**
 * Whether holding the button and dragging draws this tool, as well as clicking twice.
 *
 * A rectangle is placed corner to corner, and a corner is a place you point at rather
 * than a direction you pull in, so it is two clicks and only two clicks. The lines
 * keep the drag as well, because a trend line *is* a direction you pull in and every
 * charting tool ever made has let you draw one that way.
 */
export function dragDraws(id) {
  return id !== 'rect'
}

// The retracement levels, and the colour each one is read by.
//
// Taken from TradingView's defaults rather than invented, because the numbers are a
// convention and so are their colours, a trader who has looked at a fib before is
// looking for the green 0.618, and renumbering or recolouring it makes them read the
// labels instead of the chart.
export const FIBS = [
  { level: 0, colour: '#787B86' },
  { level: 0.236, colour: '#F23645' },
  { level: 0.382, colour: '#81C784' },
  { level: 0.5, colour: '#4CAF50' },
  { level: 0.618, colour: '#009688' },
  { level: 0.786, colour: '#00BCD4' },
  { level: 1, colour: '#787B86' },
]

// How close the pointer has to be to a drawing to hit it, and to one of its anchors.
// The anchor reach is the larger of the two, so that grabbing the end of a line to
// move it beats grabbing the line to slide it, the end is the smaller target and it
// is the one you aimed at deliberately.
export const HIT_PX = 6
export const HANDLE_PX = 8

let seq = 0

const newId = () => `d${Date.now().toString(36)}${(seq++).toString(36)}`

export function newDrawing(tool, at) {
  return { id: newId(), tool, a: { ...at }, b: { ...at } }
}

// How far down and to the right a pasted copy lands from what it copies, in
// pixels. On top of the original it would look like nothing had happened, and
// a second paste would land on the first.
export const PASTE_PX = 20

/**
 * A copy of a drawing to paste, with an id of its own, moved PASTE_PX across
 * and down on the chart it is pasted on.
 *
 * Measured in pixels on that chart and moved in time and price, so the step
 * looks the same at any zoom. Where a chart is to be kept or left out is
 * dropped with the old id: the copy is a new drawing on the chart it is pasted
 * onto, and addDrawing decides that the way it decides for a line drawn there.
 */
export function pastedCopy(d, m) {
  const { slot, offSlots, kind, ...rest } = d     // eslint-disable-line no-unused-vars
  return { ...movedPx(rest, m, PASTE_PX, PASTE_PX), id: newId() }
}

/**
 * A drawing, after the chart in slot `closed` has been closed.
 *
 * The charts after it each move one place up, and a drawing kept to one of
 * them moves with it, the way its colours and indicators do; see slotClosed
 * in paneprefs.js. One kept to the closed chart itself loses its slot and
 * shows on every chart of its pair and kind: a line somebody has to take off
 * again is better than work hidden on a chart that no longer exists.
 *
 * The same object back when nothing about it changes.
 */
export function drawingSlotClosed(d, closed) {
  const atSlot = d.slot != null && d.slot >= closed
  const offs = d.offSlots?.some((s) => s >= closed)
  if (!atSlot && !offs) return d
  const out = { ...d }
  if (atSlot) {
    if (d.slot === closed) delete out.slot
    else out.slot = d.slot - 1
  }
  if (offs) {
    const left = d.offSlots.filter((s) => s !== closed).map((s) => (s > closed ? s - 1 : s))
    if (left.length) out.offSlots = left
    else delete out.offSlots
  }
  return out
}

/**
 * A drawing, after the charts in slots `a` and `b` have traded places: one
 * kept to either chart, or taken off either, goes with its chart. The same
 * object back when it is kept to neither.
 */
export function drawingSlotsSwapped(d, a, b) {
  const other = (s) => (s === a ? b : s === b ? a : s)
  const atSlot = d.slot === a || d.slot === b
  const offs = d.offSlots?.some((s) => s === a || s === b)
  if (!atSlot && !offs) return d
  const out = { ...d }
  if (atSlot) out.slot = other(d.slot)
  if (offs) out.offSlots = d.offSlots.map(other)
  return out
}

/** Every market's drawings, after two charts traded places. See drawingSlotsSwapped. */
export function slotsSwappedIn(bySym, a, b) {
  if (a === b) return bySym
  return mapDrawings(bySym, (d) => drawingSlotsSwapped(d, a, b))
}

// Every market's drawings with `fn` applied to each, the same object back
// when it changed none.
function mapDrawings(bySym, fn) {
  let changed = false
  const out = {}
  for (const [sym, list] of Object.entries(bySym || {})) {
    const next = list.map(fn)
    if (next.some((d, i) => d !== list[i])) {
      out[sym] = next
      changed = true
    } else {
      out[sym] = list
    }
  }
  return changed ? out : bySym
}

/** Every market's drawings, after a chart has been closed. See drawingSlotClosed. */
export function slotClosedIn(bySym, closed) {
  return mapDrawings(bySym, (d) => drawingSlotClosed(d, closed))
}

// How far an arrow key carries the picked drawing, in pixels, and how far
// with Shift held. One pixel is the step a mouse cannot be trusted to make;
// ten is for crossing the chart without holding the key for a second.
export const NUDGE_PX = 1
export const NUDGE_FAR_PX = 10

/**
 * A drawing moved `dx` pixels across and `dy` down on the chart `m` draws.
 *
 * Measured from its first anchor and applied in time and price to both, the
 * way a drag moves it, so the shape keeps its size and the step looks the
 * same at any zoom. A step the map cannot turn into time or price, off the
 * end of a series, leaves that axis where it was.
 */
export function movedPx(d, m, dx, dy) {
  const x = m.x(d.a.t)
  const y = m.y(d.a.p)
  const dt = m.t(x + dx) - d.a.t
  const dp = m.p(y + dy) - d.a.p
  return moveBy(d, Number.isFinite(dt) ? dt : 0, Number.isFinite(dp) ? dp : 0)
}

// Which way each arrow key carries a drawing, in screen pixels.
export const NUDGE_DIR = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

// The style fields a drawing carries, the ones its settings change.
export const STYLE_FIELDS = ['colour', 'width', 'priceTag']

/** Which of its style fields a drawing changed between `was` and `now`. */
export const restyled = (was, now) => (
  was && now ? STYLE_FIELDS.filter((f) => was[f] !== now[f]) : []
)

// ---- geometry ---------------------------------------------------------------

// The two ends of a drawing in pixels.
//
// A ray locked to an axis has no second end to read: it runs forward from where
// it was put, or upward, and the point it is given is a step in that direction
// for extend() to follow to the edge of the plot. A step rather than the edge
// itself because extend does that arithmetic already, and one place doing it is
// one place to be wrong.
//
// Decided here rather than at the moment of the drag, so the painter, the hit
// test and the handles agree about where the line is without any of them
// knowing the rule. Anything stored by the version that took a direction from a
// second click is drawn by this rule too, there is no `b` here to disagree
// with.
function screen(d, m) {
  const A = { x: m.x(d.a.t), y: m.y(d.a.p) }
  if (d.tool === 'hray') return { A, B: { x: A.x + 1, y: A.y } }
  if (d.tool === 'vray') return { A, B: { x: A.x, y: A.y - 1 } }
  if (d.tool === 'avwap') {
    // Anchored where the line starts, which is the anchor bar's own average
    // price rather than wherever on that bar the click landed.
    const first = m.avwap?.(d.a.t, !d.aimed)?.[0]
    const at = first ? { x: first.x, y: first.y } : A
    return { A: at, B: { x: at.x + 1, y: at.y } }
  }
  return { A, B: { x: m.x(d.b.t), y: m.y(d.b.p) } }
}

// Where a line through A and B leaves the plot, going the way B lies from A.
//
// Rays are not drawn "very long and clipped": a segment ten thousand pixels past the
// edge is fine for a stroke and useless for a click, because the distance-to-segment
// test would then match the pointer against a line that visibly stops at the edge.
// Stopping the geometry at the boundary keeps the two honest.
function extend(A, B, plot) {
  const dx = B.x - A.x
  const dy = B.y - A.y
  if (!dx && !dy) return B
  let k = Infinity
  if (dx > 0) k = Math.min(k, (plot.x + plot.w - A.x) / dx)
  if (dx < 0) k = Math.min(k, (plot.x - A.x) / dx)
  if (dy > 0) k = Math.min(k, (plot.y + plot.h - A.y) / dy)
  if (dy < 0) k = Math.min(k, (plot.y - A.y) / dy)
  if (!isFinite(k) || k < 1) k = 1          // B already outside: the segment is enough
  return { x: A.x + dx * k, y: A.y + dy * k }
}

function distToSegment(px, py, A, B) {
  const dx = B.x - A.x
  const dy = B.y - A.y
  const len2 = dx * dx + dy * dy
  if (!len2) return Math.hypot(px - A.x, py - A.y)
  let t = ((px - A.x) * dx + (py - A.y) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (A.x + t * dx), py - (A.y + t * dy))
}

// The x range a fib's levels span: from the earlier anchor to the right edge.
//
// Extended right on purpose. A retracement drawn on a swing that finished an hour ago
// is not a picture of that swing, it is a set of prices you expect the next hour to
// react at, levels that stopped where the swing did would have nothing to say about
// the candles you are actually watching.
function fibSpan(A, B, plot) {
  return { x0: Math.min(A.x, B.x), x1: plot.x + plot.w }
}

function fibPrice(d, level) {
  return d.a.p + (d.b.p - d.a.p) * level
}

// ---- hit testing ------------------------------------------------------------

// The captions, hit-tested as boxes because that is what they look like.
//
// Their heights are exact, `label` stacks two 11px lines with padding, and a fib's
// price sits seven pixels clear of its own line. The widths are estimates: they depend
// on the numbers, and measuring text needs a canvas that a hit test does not have. Both
// are set a little wide of a typical caption, so pointing at a number you can read
// lands on the drawing that wrote it.
const FIB_LABEL_W = 130
const FIB_LABEL_H = 15

const MEASURE_LABEL_DY = 26
const MEASURE_LABEL_W = 128
const MEASURE_LABEL_H = 36

// Anywhere on a box, edges and inside alike.
//
// Both boxes are painted with a fill, and a filled shape is an object rather than an
// outline, so it is taken hold of by pointing at it, not by finding its one-pixel
// border. The cost is real and deliberate: a press inside a box selects the box
// instead of starting a pan, so panning is begun from clear ground. That is the same
// bargain the open position's tp and sl bands already make, and the box is a thing
// you put there on purpose and can move or delete in a keystroke.
function overBox(px, py, A, B) {
  return px >= Math.min(A.x, B.x) - HIT_PX && px <= Math.max(A.x, B.x) + HIT_PX
    && py >= Math.min(A.y, B.y) - HIT_PX && py <= Math.max(A.y, B.y) + HIT_PX
}

export function hit(d, px, py, m) {
  if (px < m.plot.x || px > m.plot.x + m.plot.w) return false
  if (py < m.plot.y || py > m.plot.y + m.plot.h) return false
  const { A, B } = screen(d, m)
  switch (d.tool) {
    case 'trend':
      return distToSegment(px, py, A, B) <= HIT_PX
    case 'ray':
    case 'hray':
    case 'vray':
      return distToSegment(px, py, A, extend(A, B, m.plot)) <= HIT_PX
    case 'hline':
      return Math.abs(py - A.y) <= HIT_PX
    case 'avwap': {
      const path = m.avwap?.(d.a.t, !d.aimed) || []
      for (let k = 1; k < path.length; k++) {
        if (distToSegment(px, py, path[k - 1], path[k]) <= HIT_PX) return true
      }
      // Its bands too, the ones switched on. They are drawn as part of it, and a
      // click on one selected the chart behind it, so the anchored VWAP could
      // only be taken hold of by finding the middle of three lines.
      const count = path[0]?.bands?.length || 0
      for (let b = 0; b < count; b++) {
        if (!bandStyle(m.avwapStyle, b).on) continue
        for (const side of ['up', 'lo']) {
          for (let k = 1; k < path.length; k++) {
            const P = { x: path[k - 1].x, y: path[k - 1].bands[b][side] }
            const Q = { x: path[k].x, y: path[k].bands[b][side] }
            if (!isFinite(P.y) || !isFinite(Q.y)) continue
            if (distToSegment(px, py, P, Q) <= HIT_PX) return true
          }
        }
      }
      return false
    }
    case 'vline':
      return Math.abs(px - A.x) <= HIT_PX
    case 'rect':
      return overBox(px, py, A, B)
    // A measure is the one drawing whose anchors are not on anything it draws: the
    // diagonal from a to b is never stroked, only the box around it, the arrow up the
    // middle and the caption below. Testing that invisible diagonal, which is what
    // this used to do, sharing a case with the trend line, meant the whole shape
    // could be seen and none of it could be clicked, so it could never be selected and
    // never deleted.
    case 'measure': {
      if (overBox(px, py, A, B)) return true
      // The caption is the one part that hangs outside the box.
      const mx = (A.x + B.x) / 2
      const cap = { x: mx, y: B.y + (d.b.p >= d.a.p ? -1 : 1) * MEASURE_LABEL_DY }
      return Math.abs(px - cap.x) <= MEASURE_LABEL_W / 2
        && Math.abs(py - cap.y) <= MEASURE_LABEL_H / 2
    }
    case 'fib': {
      const { x0, x1 } = fibSpan(A, B, m.plot)
      if (px < x0 - HIT_PX || px > x1) return false
      // The line, or the number sitting just above it. The label is the part of a fib
      // that looks most like something you could take hold of, and it is drawn clear
      // of its own line, so a hit test that only knew about the line missed the one
      // place the eye aims at by about a pixel more than it allows.
      return FIBS.some((f) => {
        const y = m.y(fibPrice(d, f.level))
        if (Math.abs(py - y) <= HIT_PX) return true
        return px <= x0 + FIB_LABEL_W && py >= y - FIB_LABEL_H && py <= y
      })
    }
    default:
      return false
  }
}

// Which end of a drawing the pointer is on, if either. A one-point tool has only `a`,
// and its handle sits where the anchor was placed even though the line runs the width
// of the chart, so a horizontal line is moved by its dot, not from anywhere along it.
// A fib has none: its borders resize it instead, see edgeAt.
export function handleAt(d, px, py, m) {
  if (d.tool === 'fib') return null
  const { A, B } = screen(d, m)
  const near = (P) => Math.hypot(px - P.x, py - P.y) <= HANDLE_PX
  if (toolPoints(d.tool) === 1) return near(A) ? 'a' : null
  if (near(B)) return 'b'                 // the end you just dragged out, tested first
  if (near(A)) return 'a'
  return null
}

/**
 * Which border of a fib the pointer is on, if any, as the anchor it moves and the
 * one half of that anchor it moves: `p` for its price, `t` for its time.
 *
 * These are how a fib is resized, in place of the two dots at the ends of the
 * swing it had before. The swing is the one part of a fib drawn faint on purpose,
 * so resizing one meant finding an eight pixel circle on a dotted line. The
 * borders are the shape's outline: the 0 line is anchor a's price, the 1 line is
 * anchor b's, and the left edge is whichever anchor is earlier. The right edge is
 * the plot's own and is not a border. The later anchor's time only tilts the
 * faint swing, so nothing is lost with the dots.
 */
export function edgeAt(d, px, py, m) {
  if (d.tool !== 'fib') return null
  const { A, B } = screen(d, m)
  const { x0, x1 } = fibSpan(A, B, m.plot)
  if (px < x0 - HIT_PX || px > x1) return null
  if (Math.abs(py - A.y) <= HIT_PX) return { which: 'a', axis: 'p' }
  if (Math.abs(py - B.y) <= HIT_PX) return { which: 'b', axis: 'p' }
  if (Math.abs(px - x0) <= HIT_PX
      && py >= Math.min(A.y, B.y) && py <= Math.max(A.y, B.y)) {
    return { which: A.x <= B.x ? 'a' : 'b', axis: 't' }
  }
  return null
}

/**
 * The settings gear and the cross beside a selected line: how far apart they
 * start, and how far in from the plot's right edge the gear starts when the
 * pair sits at that edge. 53 is the gear (24), a gap (3), the cross (24) and
 * two pixels clear of the price scale, so neither covers a label on it.
 */
export const LEG_STEP = 27
export const LEG_IN = 53

/**
 * Where the cross that removes a selected drawing goes.
 *
 * Beside an anchor rather than at the middle of the shape: the anchors are
 * where the handles are, so it is where the hand already is after a click that
 * picked the drawing, and the middle of a rectangle is over the chart the
 * drawing was made to point at.
 *
 * The right-hand anchor of the two, which is the end a line was dragged out to
 * and the end nothing is usually drawn past. Clamped into the plot so a
 * drawing anchored off the edge of the view still has a cross that can be
 * reached.
 */
export function crossAt(d, m, plot) {
  const fit = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  // The anchored VWAP reads as an indicator, a line that runs to the live bar,
  // so its cross goes where an indicator's does: at the right edge of the plot,
  // level with the line's newest value on screen. Beside the anchor it sat
  // at the far left, away from the number the line is read for.
  if (d.tool === 'avwap') {
    const path = m.avwap?.(d.a.t, !d.aimed) || []
    const last = path[path.length - 1]
    if (last) return { x: plot.x + plot.w - LEG_IN, y: fit(last.y, plot.y + 10, plot.y + plot.h - 10) }
  }
  const { A, B } = screen(d, m)
  // A horizontal line and a horizontal ray both run out to the right edge, so
  // that is where the cross goes, just above the line. Beside the anchor it sat
  // wherever the line had been clicked down, often mid-chart, and travelled
  // with the bars when the chart was panned.
  if (d.tool === 'hline' || d.tool === 'hray') {
    return { x: plot.x + plot.w - LEG_IN, y: fit(A.y - 16, plot.y + 12, plot.y + plot.h - 12) }
  }
  // A fib's levels run to the right edge too, and it has no dots to sit beside,
  // so its cross is there as well, just above its top line.
  if (d.tool === 'fib') {
    return { x: plot.x + plot.w - LEG_IN, y: fit(Math.min(A.y, B.y) - 16, plot.y + 12, plot.y + plot.h - 12) }
  }
  const P = toolPoints(d.tool) === 1 || B.x < A.x ? A : B
  return {
    x: fit(P.x + 12, plot.x + 12, plot.x + plot.w - LEG_IN),
    y: fit(P.y - 16, plot.y + 12, plot.y + plot.h - 12),
  }
}

// The topmost drawing under the pointer. Later drawings are painted over earlier
// ones, so the search runs backwards and the one you can see is the one you get.
export function pick(list, px, py, m) {
  for (let i = list.length - 1; i >= 0; i--) {
    if (hit(list[i], px, py, m)) return list[i]
  }
  return null
}

// ---- editing ----------------------------------------------------------------

export function moveBy(d, dt, dp) {
  return {
    ...d,
    a: { t: d.a.t + dt, p: d.a.p + dp },
    b: { t: d.b.t + dt, p: d.b.p + dp },
  }
}

// `axis` moves only that half of the anchor, the way a border of a fib is
// dragged: the 0 line up and down changes a price and leaves its time alone.
export function setAnchor(d, which, at, axis) {
  return { ...d, [which]: axis ? { ...d[which], [axis]: at[axis] } : { ...at } }
}

// ---- painting ---------------------------------------------------------------

// The deviation bands under an anchored VWAP, in the session VWAP's own band
// colours and weight, so the two read as the same study from different starts.
// Outer bands first, so the inner ones sit on top where they converge. The pen
// lifts over a gap, which is how a band too young to exist is left undrawn
// rather than joined to the first bar that has one.
//
// `extra` is what selection adds, the same half pixel the line gets, so a
// selected anchored VWAP reads as selected across its bands too.
function paintAvwapBands(g, path, style, extra = 0) {
  const count = path[0]?.bands?.length || 0
  g.save()
  for (let b = count - 1; b >= 0; b--) {
    const { on, colour, width } = bandStyle(style, b, T.band[b % T.band.length])
    if (!on) continue
    g.lineWidth = width + extra
    g.strokeStyle = colour
    for (const side of ['up', 'lo']) {
      g.beginPath()
      let pen = false
      for (const P of path) {
        const y = P.bands[b][side]
        if (!isFinite(y)) { pen = false; continue }
        if (pen) g.lineTo(P.x, y)
        else g.moveTo(P.x, y)
        pen = true
      }
      g.stroke()
    }
  }
  g.restore()
}

// The DOM's font stack, spelled out: canvas takes a font string, not a CSS variable.
const FONT = "11px 'Inter Variable', 'Inter', system-ui, sans-serif"

export function paint(g, d, m, opts = {}) {
  const selected = !!opts.selected
  const ghost = !!opts.ghost
  // A drawing given a colour of its own keeps it while selected, and says it is
  // selected by thickness instead: the colour is what its settings are changing
  // while it is selected, and a white line would hide the change being made.
  const colour = (STYLED.has(d.tool) && d.colour) || (selected ? T.drawSel : T.draw)
  // The anchored VWAPs share one style, in their gear; everything else is its own.
  const width = (d.tool === 'avwap' ? m.avwapStyle?.width : d.width) ?? (d.tool === 'fib' ? 1 : 1.5)

  g.save()
  g.beginPath()
  g.rect(m.plot.x, m.plot.y, m.plot.w, m.plot.h)
  g.clip()
  g.font = FONT
  g.textBaseline = 'middle'
  g.lineWidth = width + (selected ? 0.5 : 0)
  g.strokeStyle = colour
  g.fillStyle = colour
  // A drawing still being dragged out is the same drawing, drawn slightly back. It
  // has to read as provisional without turning into a different shape, or the thing
  // you are aiming with is not the thing you will get.
  if (ghost) g.globalAlpha = 0.75

  const { A, B } = screen(d, m)
  switch (d.tool) {
    case 'trend':
      stroke(g, A, B)
      break
    case 'ray':
      stroke(g, A, extend(A, B, m.plot))
      break
    case 'hray': {
      const c = crisp(g, A.y, g.lineWidth)
      g.lineWidth = c.width
      stroke(g, { x: A.x, y: c.at }, { x: m.plot.x + m.plot.w, y: c.at })
      break
    }
    case 'vray': {
      const c = crisp(g, A.x, g.lineWidth)
      g.lineWidth = c.width
      stroke(g, { x: c.at, y: A.y }, { x: c.at, y: m.plot.y })
      break
    }
    case 'hline': {
      const c = crisp(g, A.y, g.lineWidth)
      g.lineWidth = c.width
      stroke(g, { x: m.plot.x, y: c.at }, { x: m.plot.x + m.plot.w, y: c.at })
      break
    }
    case 'vline': {
      const c = crisp(g, A.x, g.lineWidth)
      g.lineWidth = c.width
      stroke(g, { x: c.at, y: m.plot.y }, { x: c.at, y: m.plot.y + m.plot.h })
      break
    }
    case 'rect':
      paintRect(g, A, B, colour)
      break
    case 'fib':
      paintFib(g, d, A, B, m, colour, width + (selected ? 0.5 : 0))
      break
    case 'measure':
      paintMeasure(g, d, A, B, m)
      break
    case 'avwap': {
      const path = m.avwap?.(d.a.t, !d.aimed) || []
      paintAvwapBands(g, path, m.avwapStyle, selected ? 0.5 : 0)
      // Its own colour once one is picked in the gear, the Drawings mark until
      // then. Selected reads as selected by thickness once it has a colour, see
      // `colour` above.
      g.strokeStyle = m.avwapStyle?.colour || colour
      g.beginPath()
      path.forEach((P, k) => (k ? g.lineTo(P.x, P.y) : g.moveTo(P.x, P.y)))
      g.stroke()
      break
    }
    default:
      break
  }

  if (selected) paintHandles(g, d, A, B)
  g.restore()

  // Outside the clip, because the axis is outside the plot. A horizontal line is a
  // price, and a price that is not on the price axis makes you read it off the
  // gridline labels either side of it. Unless its settings say otherwise: a
  // dozen levels put a dozen tags on the scale, and the ones you only want to
  // see the line of are switched off one at a time; see tagShown.
  if (TAGGED.has(d.tool) && tagShown(d) && m.tag) {
    m.tag(g, A.y, fmt(d.a.p, m.dp), colour)
  }
  // Its reading at the live bar, which is the number an anchored VWAP is
  // drawn to give. Switched in its gear, one switch for all of them, since
  // they share one style.
  if (d.tool === 'avwap' && tagShown(m.avwapStyle) && m.tag) {
    const path = m.avwap?.(d.a.t, !d.aimed) || []
    const last = path[path.length - 1]
    const ink = m.avwapStyle?.colour || colour
    if (last?.live) m.tag(g, last.y, fmt(last.v, m.dp), ink)
  }
}

// crisp() lives in ./crisp.js, shared with the rest of the chart.
export { crisp }

function stroke(g, A, B) {
  g.beginPath()
  g.moveTo(A.x, A.y)
  g.lineTo(B.x, B.y)
  g.stroke()
}

function paintRect(g, A, B, colour) {
  const x = Math.min(A.x, B.x)
  const y = Math.min(A.y, B.y)
  const w = Math.abs(B.x - A.x)
  const h = Math.abs(B.y - A.y)
  g.save()
  // Barely a fill. A box is drawn round candles you want to keep looking at, and a
  // tint heavy enough to notice is a tint heavy enough to shift the colour of every
  // candle inside it.
  g.globalAlpha *= 0.1
  g.fillStyle = colour
  g.fillRect(x, y, w, h)
  g.restore()
  g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h))
}

function paintFib(g, d, A, B, m, colour, width = 1) {
  const { x0, x1 } = fibSpan(A, B, m.plot)

  // The swing the levels came from, dashed and dimmed. It is the input, not a level:
  // drawn at full weight it is the boldest line in a picture whose whole point is the
  // horizontals.
  g.save()
  g.globalAlpha *= 0.5
  g.setLineDash([4, 4])
  g.lineWidth = 1
  g.strokeStyle = colour
  stroke(g, A, B)
  g.restore()

  const ys = FIBS.map((f) => m.y(fibPrice(d, f.level)))

  // Bands between neighbouring levels, so the eye can see which zone price is in
  // without tracing back to a label. At 0.055 they all but vanished into the dark
  // background, which left the zones they exist to show unreadable.
  g.save()
  g.globalAlpha *= 0.14
  for (let i = 0; i < FIBS.length - 1; i++) {
    g.fillStyle = FIBS[i + 1].colour
    g.fillRect(x0, Math.min(ys[i], ys[i + 1]), x1 - x0, Math.abs(ys[i + 1] - ys[i]))
  }
  g.restore()

  g.lineWidth = crisp(g, 0, width).width
  for (let i = 0; i < FIBS.length; i++) {
    const y = crisp(g, ys[i], width).at
    g.strokeStyle = FIBS[i].colour
    g.beginPath()
    g.moveTo(x0, y)
    g.lineTo(x1, y)
    g.stroke()

    g.fillStyle = FIBS[i].colour
    g.textAlign = 'left'
    g.fillText(`${FIBS[i].level}  ${fmt(fibPrice(d, FIBS[i].level), m.dp)}`,
               x0 + 6, y - 7)
  }
}

// A ruler, coloured by the direction it was dragged.
//
// The three numbers are the ones a trader asks in that order: how far, how far as a
// fraction of price, and how long it took. Percent is the one that transfers between
// symbols, 400 points means nothing until you know whether it is BTC or XRP.
function paintMeasure(g, d, A, B, m) {
  const up = d.b.p >= d.a.p
  const colour = up ? T.up : T.down
  const x0 = Math.min(A.x, B.x)
  const x1 = Math.max(A.x, B.x)
  const y0 = Math.min(A.y, B.y)
  const y1 = Math.max(A.y, B.y)

  g.save()
  g.globalAlpha *= 0.12
  g.fillStyle = colour
  g.fillRect(x0, y0, x1 - x0, y1 - y0)
  g.restore()

  g.strokeStyle = colour
  g.fillStyle = colour
  g.lineWidth = 1
  g.setLineDash([4, 3])
  g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5,
               Math.round(x1 - x0), Math.round(y1 - y0))
  g.setLineDash([])

  // The arrow runs from the first anchor to the second, which is what says whether
  // this was measured up or down, a box alone cannot.
  const mx = (A.x + B.x) / 2
  stroke(g, { x: mx, y: A.y }, { x: mx, y: B.y })
  const dir = up ? 1 : -1
  g.beginPath()
  g.moveTo(mx, B.y)
  g.lineTo(mx - 4, B.y + 6 * dir)
  g.lineTo(mx + 4, B.y + 6 * dir)
  g.closePath()
  g.fill()

  const dp = d.b.p - d.a.p
  const pct = d.a.p ? (dp / d.a.p) * 100 : 0
  // How many bars the measure spans.
  //
  // A subtraction over the step on a timed chart, and a difference of two
  // indices on a range one, where there is no step, because a range bar takes
  // as long as it takes. `m.x` already resolves a time to a bar position, so
  // the count comes back out of the same lookup the line was drawn with rather
  // than a second one that could disagree with it.
  const bars = m.times
    ? Math.round(m.i(d.b.t) - m.i(d.a.t))
    : Math.round((d.b.t - d.a.t) / m.step)
  const lines = [
    `${dp >= 0 ? '+' : ''}${fmt(dp, m.dp)}  (${pct >= 0 ? '+' : ''}${fmt(pct, 2)}%)`,
    `${Math.abs(bars)} bars  ${duration(Math.abs(d.b.t - d.a.t))}`,
  ]
  label(g, mx, B.y + (up ? -1 : 1) * 26, lines, colour)
}

function paintHandles(g, d, A, B) {
  if (d.tool === 'fib') return            // resized by its borders, see edgeAt
  const one = toolPoints(d.tool) === 1
  const pts = one ? [A] : [A, B]
  for (const P of pts) {
    g.fillStyle = T.bg
    g.strokeStyle = T.drawSel
    g.lineWidth = 1.5
    g.beginPath()
    g.arc(P.x, P.y, 4, 0, Math.PI * 2)
    g.fill()
    g.stroke()
  }
}

// A small filled caption, centred on x. Kept inside the plot so a measurement taken
// at the edge of the screen still says what it measured.
function label(g, x, y, lines, colour) {
  g.save()
  g.font = FONT
  g.textBaseline = 'middle'
  g.textAlign = 'center'
  const w = Math.max(...lines.map((l) => g.measureText(l).width)) + 16
  const h = lines.length * 14 + 8
  const left = x - w / 2
  const top = y - h / 2
  g.globalAlpha = 1
  g.fillStyle = T.panel2
  g.fillRect(left, top, w, h)
  g.strokeStyle = colour
  g.lineWidth = 1
  g.strokeRect(left + 0.5, top + 0.5, w - 1, h - 1)
  g.fillStyle = colour
  lines.forEach((l, i) => g.fillText(l, x, top + 11 + i * 14))
  g.restore()
}

function duration(ms) {
  const min = Math.round(ms / 60000)
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `${h}h ${min % 60}m` : `${h}h`
  const days = Math.floor(h / 24)
  return h % 24 ? `${days}d ${h % 24}h` : `${days}d`
}

// ---- storage ----------------------------------------------------------------

// Keyed by symbol, not by pane and not by timeframe.
//
// By symbol because a level is a fact about a market: the line you drew on BTCUSDT is
// the same line whichever pane or timeframe you look at it from, and a chart that
// forgot your work because you clicked 5m would not be worth drawing on. That only
// works because anchors are stored in time and price, see the top of this file.
const KEY = 'tb.drawings.v1'

export function loadDrawings() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(
      Object.entries(v).map(([sym, list]) => [sym, (list || []).filter(placeable).map(untimed)]),
    )
  } catch {
    return {}
  }
}

/**
 * Whether a stored drawing can be put back on a chart.
 *
 * Every anchor is a time and a price, and a drawing missing either has nowhere
 * to go: it used to be drawn at the origin of the series instead, which on a
 * range chart is a box stretching back to the first bar loaded. Dropped on the
 * way in rather than defended against at every paint site, and dropped quietly,
 * there is nothing the user can do about a drawing whose position was never
 * written down.
 *
 * These exist because barTime once returned undefined for a fractional index on
 * a range series, so anything placed with the magnet off saved without its `t`.
 * That is fixed at the source; this is what clears out what it already wrote.
 */
function placeable(d) {
  if (!d || !d.a) return false
  for (const at of [d.a, d.b]) {
    if (!at) continue
    if (!Number.isFinite(at.t) || !Number.isFinite(at.p)) return false
  }
  return toolPoints(d.tool) === 1 || !!d.b
}

/**
 * A drawing with what an older build tied it to taken off.
 *
 * "One chart only" was once kept as the timeframe the drawing was made on, in
 * `tf`, with `off` for the timeframes a shared one had been removed from. It is
 * the pane's slot now, and nothing in either field says which pane that was,
 * so both go and the drawing shows on every chart of its pair. Hidden work is
 * worse than a line somebody has to take off again.
 *
 * Every chart of its kind, that is: the timeframe does say whether it was a
 * time chart or a range one, and that is kept as `kind` on the way out.
 */
function untimed(d) {
  if (d.tf === undefined && d.off === undefined) return d
  const { tf, off: _off, ...rest } = d
  if (tf !== undefined && !rest.kind) rest.kind = isRangeTf(tf) ? 'range' : 'time'
  return rest
}

// The colour and thickness each tool last gave a drawing, so the next one it
// draws comes out the same. Its own key rather than a field in the drawings:
// it is a fact about the hand, not about any one market's lines.
const STYLE_KEY = 'tb.drawstyle.v1'

/**
 * A drawing's own colour, thickness and price tag, without the ones it was
 * never given. `priceTag` is kept only when it is off, which is the only
 * value anybody sets it to; see tagShown.
 */
export function styleOf(d) {
  const out = {}
  if (d?.colour != null) out.colour = d.colour
  if (d?.width != null) out.width = d.width
  if (d?.priceTag === false) out.priceTag = false
  return out
}

export function loadToolStyles() {
  try {
    const v = JSON.parse(localStorage.getItem(STYLE_KEY) || '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v).map(([tool, s]) => [tool, styleOf(s)]))
  } catch {
    return {}
  }
}

export function saveToolStyles(byTool) {
  try {
    const keep = Object.fromEntries(Object.entries(byTool).filter(([, s]) => Object.keys(s).length))
    if (Object.keys(keep).length) localStorage.setItem(STYLE_KEY, JSON.stringify(keep))
    else localStorage.removeItem(STYLE_KEY)
  } catch {
    /* private mode; the style lasts for this page only */
  }
}

export function saveDrawings(bySymbol) {
  try {
    const keep = Object.fromEntries(
      Object.entries(bySymbol).filter(([, list]) => list && list.length),
    )
    if (Object.keys(keep).length) localStorage.setItem(KEY, JSON.stringify(keep))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode; drawings live for this page only */
  }
}

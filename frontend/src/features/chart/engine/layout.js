// The chart's fixed dimensions.
//
// Every number here is a decision about how the chart is laid out, and the
// reasoning beside each one is why it is that number rather than a nearby one.
// They were spread down the top of Chart.jsx and are read from two files now,
// the component works out its rectangles from them and the paint draws inside
// those, so they are declared in neither.
//
// Fixed pixels rather than fractions of the window, deliberately. A chart that
// rescales its own furniture with the window changes how steep a swing looks
// without changing a single number.

// Canvas takes a font string rather than a CSS variable, so the stack is spelled out
// here and in drawings.js. Both have to match --font in the stylesheet.
export const CANVAS_FONT = "11px 'Inter Variable', 'Inter', system-ui, sans-serif"

// The right-hand price axis.
//
// Sized to what it draws rather than to the longest price any market could
// have. A label starts 8px in and the figures are 11px Inter, so nine
// characters, "0.0012345", or "1,234,567" with its commas, land inside 66
// and the six or seven a major trades in leave a margin rather than a third of
// the strip empty. It was 76, which is the width the last-price tag is drawn
// at as well, so the empty ground was doubly visible.
//
// A market that quotes finer than eight decimal places, zoomed far enough in
// for the axis to show all of them, is the case this does not fit: the tenth
// character runs into the level gutter beside it rather than being cut off,
// which is legible and rare. The alternative is an axis that measures its own
// labels and hands the width back to the layout, and that is a wider change
// than the strip it would save.
//
// This is also the widest the axis gets. Its left edge can be dragged in, so a
// market with short prices can give the room back to the candles, for as long
// as the pane is open; nothing is saved, see ChartPane.jsx. It cannot be dragged out:
// this width already holds the prices it was sized for, and anything wider
// is the axis taking the chart's room.
export const PRICE_W = 66
// How far in that drag goes. The floor still holds five figures and a point,
// "0.079", past the 8px inset; below that the axis is a stripe with no prices
// on it.
export const PRICE_W_MIN = 40
// The strip beyond the price axis, where a level names itself rather than
// standing on a price. Wide enough for PDH at the axis font and nothing more:
// it is a margin the chart gives up, so it gives up as little as it can.
export const PD_W = 40
// The least distance between two pills. One pixel more than the box is tall, so
// a stack reads as a stack rather than as one thick block.
export const PD_STACK = 19
// How far a pill has to be from its own price before it says so.
//
// A pill nudged by a couple of pixels is still on its level as far as anybody
// reading the chart is concerned, and a caret on every pill in a busy strip
// would mean nothing. Four is a third of the box's height: below that the
// mark is noise, above it the box is sitting on a price that is not its own.
export const PD_ADRIFT = 4
// How far a pill reaches left to fit its caret.
//
// The strip is cut to the width of its longest name and nothing more, so a
// caret in front of one does not fit: "VWAP" already fills the box, and drawing
// the mark on the front of it hung the glyph out over the price axis. The box
// grows leftwards to hold it instead, the same direction it opens on hover,
// so the name stays exactly where it was and only the pills that have something
// to say get any wider.
export const PD_CARET = 9
export const TIME_H = 26            // bottom time axis
export const PAD = { top: 12, left: 8 }
export const MIN_BARS = 15
export const MAX_BARS = 6000
// How many bars a pane shows on arrival. Also the widest a market with less
// history than this can be zoomed out to, so the width it opened at is one a
// pan and a wheel can keep. See clampView.
export const OPEN_BARS = 220
// Empty space kept to the right of the newest candle, as a fraction of the window.
// Without it the live candle is glued to the price axis and you cannot see it move.
export const RIGHT_MARGIN = 0.12
// Pixels of vertical drag on the price axis that scale the range by e, about 2.7x.
// Higher is less sensitive. Setting a price scale is a deliberate, aim-for-it
// gesture, so it wants to be slower than panning, at 180 a small wrist movement
// overshot and getting the scale you wanted took several tries.
export const PRICE_DRAG_PX = 360
// The oscillator pane under the price, and the gap that separates them.
//
// Fixed rather than a fraction of the window: an RSI is read against 30 and 70, which
// are lines at fixed places on a fixed scale, and a pane that grew with the window
// would change how steep every swing looked without changing a single number.
export const SUB_H = 96
export const SUB_GAP = 10
// How small a pane is let go, and how much of the price chart has to be left
// above them all. Forty holds a legend and a line with room to tell up from
// down; below it an RSI is a stripe. The price chart gets more, because it is
// what the panes are under, and a stack of them that squeezed it to a strip
// would be a chart of oscillators with some candles attached.
export const SUB_H_MIN = 40
export const PLOT_H_MIN = 120
// How far either side of the middle of a gap the border can be taken hold of.
// The gap is ten pixels, so this is the whole of it and one pixel into each
// pane, which is enough to find without aiming.
export const SPLIT_PX = 6

/**
 * How tall each oscillator pane is drawn, in the order they are stacked.
 *
 * Each pane keeps the height it was dragged to on its own settings, `paneH`,
 * and one that has never been dragged is SUB_H. Still pixels rather than a
 * fraction, for the reason SUB_H gives: a pane that grew with the window would
 * change how steep a swing looks without changing a number.
 *
 * `room` is what the panes may share, the canvas less the time axis, the gaps
 * and the least the price chart keeps. A window made smaller than the heights
 * it was given scales every pane down by the same factor rather than pushing
 * the bottom one off the canvas, and gives them back as it grows again,
 * because what is stored is not changed.
 *
 * @param {string[]} keys
 * @param {Record<string, {paneH?: number}>} indicators
 * @param {number} room
 * @param {Record<string, number> | null} [live] heights of a drag in progress
 */
export function subHeights(keys, indicators, room, live = null) {
  const want = keys.map((k) => {
    const h = live?.[k] ?? indicators?.[k]?.paneH
    return Number.isFinite(h) ? Math.max(SUB_H_MIN, h) : SUB_H
  })
  const sum = want.reduce((a, b) => a + b, 0)
  if (!(sum > room)) return want
  const scale = Math.max(room, 0) / sum
  return want.map((h) => Math.max(SUB_H_MIN, Math.floor(h * scale)))
}

/**
 * Which border a point is on, as the index of the pane below it, or -1.
 *
 * The border above the first pane is the one between it and the price chart;
 * the others are between two panes. Only across the plot's width: the price
 * axis beside it has drags of its own.
 */
export function splitAt(x, y, plot, subRects) {
  if (x < plot.x || x > plot.x + plot.w) return -1
  for (let i = 0; i < subRects.length; i++) {
    if (Math.abs(y - (subRects[i].y - SUB_GAP / 2)) <= SPLIT_PX) return i
  }
  return -1
}

/**
 * The heights a border dragged `dy` pixels leaves, from the heights it was
 * taken hold of at.
 *
 * Between two panes the drag trades height between them and nothing else
 * moves, which is what the hand expects of a border. Above the first pane it
 * trades with the price chart, which is whatever the panes leave, so only the
 * pane's own height changes. Either way nothing goes below its floor.
 *
 * @param {number} i the pane below the border
 * @param {number} dy pixels moved, down positive
 * @param {number[]} from pane heights when the drag began
 * @param {number} plotH the price chart's height when the drag began
 */
export function dragSplit(i, dy, from, plotH) {
  const out = from.slice()
  if (i === 0) {
    const most = from[0] + Math.max(0, plotH - PLOT_H_MIN)
    out[0] = Math.round(Math.min(most, Math.max(SUB_H_MIN, from[0] - dy)))
    return out
  }
  const pair = from[i - 1] + from[i]
  const below = Math.min(pair - SUB_H_MIN, Math.max(SUB_H_MIN, from[i] - dy))
  out[i] = Math.round(below)
  out[i - 1] = pair - out[i]
  return out
}

// How far a resting order's mark reaches in from the price axis. Long enough to
// carry its size and to be aimed at, short enough that ten of them are a column
// of ticks beside the axis rather than a grille over the candles.
export const STUB_W = 54

// The legend's own height: what a 10px label drawn on the middle baseline
// actually occupies. It is the oscillator panes' now, the price chart names
// nothing, see the paint, so the gap that used to separate two names on one
// row went with them.
export const LEG_H = 12

// How close the pointer has to be to a level to grab it. Generous, because these
// are one-pixel lines and the alternative to a forgiving target is a chart that
// pans when you meant to move a stop. Measured against a real pointer, five was
// still a miss more often than not.
export const GRAB_PX = 8

// How far the pointer may travel while still counting as a click rather than a
// drag.
export const DRAG_SLOP = 2

// How long the second press of a double click may be held before it stops
// being a click. A quick tap then press and hold on a fib's border is reaching
// for the border to drag it, and the browser still calls the pair a double
// click; held past this, or moved past DRAG_SLOP, the press is a drag and opens
// nothing. A clicked press lasts around a tenth of a second.
export const HOLD_MS = 250

/**
 * Whether the press that ended a double click was a click, so the double click
 * may open what it opens.
 *
 * @param {{moved: boolean, held: number}|null} press how the last press ended
 * @returns {boolean}
 */
export function pressWasClick(press) {
  if (!press) return true
  return !press.moved && press.held < HOLD_MS
}

/**
 * Where a strip of level pills is drawn, given where each one wants to be.
 *
 * Two levels a few ticks apart are two boxes in the same place, and the one
 * underneath is a name nobody can read. So a run of them is spread out, and
 * how the spreading is shared is the whole of what this does.
 *
 * Pushing each colliding pill down onto the one above was the first version and
 * it is wrong in a way that is easy to miss: the error only ever goes one way
 * and it accumulates, so the first pill of a run sits exactly on its price and
 * the last one carries the displacement of every collision before it. Five
 * pills within twenty pixels came out spanning seventy-six, and the last of
 * them was drawn several gridlines below its own level, an ST at 78,504
 * sitting under the 78,400 label, which is not a nudged label any more, it is
 * the wrong answer.
 *
 * So a run is centred instead. The pills that collide are gathered into a
 * group, the group is laid out at even spacing around the mean of what its
 * members wanted, and the movement is therefore shared: the ones above the
 * middle go up, the ones below go down, and the worst case is half of what it
 * was. Centring a group can push it into its neighbour, so groups merge and
 * re-centre until they stop touching, which is why the gather below walks
 * backwards rather than in a single pass.
 *
 * Mutates and returns `pills`, each of which must carry `raw`, where its
 * level actually is, which may be off the chart, and gets `y`, where its box
 * goes, and `off`, which way its level lies from that box.
 */
export function stackPills(pills, top, bottom) {
  // The position the layout works from is the level brought inside the plot: a
  // level a thousand pixels above the top would otherwise drag the mean of its
  // whole group up there with it. `raw` is kept for the caret.
  for (const p of pills) p.y = Math.min(bottom, Math.max(top, p.raw))
  pills.sort((a, b) => a.y - b.y)

  // Where a group of n pills centred on its members' mean puts its first one.
  const startOf = (g) => g.sum / g.n - ((g.n - 1) * PD_STACK) / 2
  const groups = []
  for (const pill of pills) {
    groups.push({ n: 1, sum: pill.y, items: [pill] })
    // Absorb backwards while the last group still runs into the one before it.
    // A merged group's mean moves, which is what can make it collide with the
    // group before that, which is what the loop is for.
    while (groups.length > 1) {
      const b = groups[groups.length - 1]
      const a = groups[groups.length - 2]
      if (startOf(b) >= startOf(a) + a.n * PD_STACK) break
      groups.splice(groups.length - 2, 2,
        { n: a.n + b.n, sum: a.sum + b.sum, items: [...a.items, ...b.items] })
    }
  }
  for (const g of groups) {
    let y = startOf(g)
    for (const pill of g.items) { pill.y = y; y += PD_STACK }
  }

  // And then inside the plot, because a group centred near an edge hangs over
  // it. Down first and up second, so a strip with more levels than it has room
  // for overflows at the bottom rather than off the top, which keeps the top
  // of the strip agreeing with the top of the chart.
  let prev = -Infinity
  for (const pill of pills) {
    pill.y = Math.max(pill.y, top, prev + PD_STACK)
    prev = pill.y
  }
  let next = Infinity
  for (let i = pills.length - 1; i >= 0; i--) {
    pills[i].y = Math.max(top, Math.min(pills[i].y, bottom, next - PD_STACK))
    next = pills[i].y
  }

  // Which way the real level lies from the box now drawing it.
  //
  // The caret used to mean one thing, this level is past the edge of the
  // chart, and now means the more useful superset: this box is not on its own
  // price, and the price is that way. A reader who cannot see that has no way to
  // tell a pill sitting on its level from one pushed two gridlines off it, which
  // is exactly the confusion the centring only halves. It cannot be removed: a
  // crowded run has to put somebody somewhere.
  for (const pill of pills) {
    pill.off = pill.raw < pill.y - PD_ADRIFT ? 'up'
      : pill.raw > pill.y + PD_ADRIFT ? 'down'
        : null
    // What the box has to give up on its left to hold that mark. Carried on the
    // pill rather than worked out twice, because the painter and the hit test
    // both need the same edge and a box you can see but not click is worse than
    // one you can do neither with.
    pill.lead = pill.off ? PD_CARET : 0
  }
  return pills
}

/**
 * Where the bare caption of a level is written, EST LIQ or AVG, or null when
 * the level is off the chart.
 *
 * Just above its line, and nudged inside the plot so a level at the very edge
 * keeps its label. A level off the chart gets no caption: pinned to the edge it
 * claimed a price that is nowhere on screen, and on a short pane a liquidation
 * far below was written over the target's box. The same rule the level boxes
 * and the axis tags already follow.
 */
export function captionY(y, plot) {
  if (!(y >= plot.y && y <= plot.y + plot.h)) return null
  return Math.min(Math.max(y - 7, plot.y + 8), plot.y + plot.h - 8)
}

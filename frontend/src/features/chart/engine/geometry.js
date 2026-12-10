// The arithmetic under the canvas: colour, scale, and where a label goes.
//
// None of it knows what a chart is. Every function here takes numbers or a
// colour string and answers one, which is why it can sit outside the component
// that used to hold it, and why it is the part of Chart.jsx that can be read,
// and checked, on its own.

import { T } from '../lib/theme'
import { fmt } from '../../../shared/lib/format.js'

// The widest digit this font draws, per font, measured once.
//
// The rest of the page gets `font-variant-numeric: tabular-nums` from `body`,
// which is what stops a figure from twitching as it counts. A canvas cannot ask
// for that: `ctx.font` takes the shorthand and the shorthand has no room for a
// font feature, so Inter draws its proportional figures and a 1 is narrower
// than a 0.
let widest = { font: '', w: 0 }
function digitWidth(g) {
  if (widest.font !== g.font) {
    let w = 0
    for (const d of '0123456789') w = Math.max(w, g.measureText(d).width)
    widest = { font: g.font, w }
  }
  return widest.w
}

/**
 * How wide a figure's box has to be, with every digit counted as the widest one.
 *
 * So the box depends on the shape of the number, how many digits, where the
 * separators are, and not on which digits happen to be showing. 79,352.1
 * ticking to 79,352.0 is the same box; 9,999 to 10,000 is not, and should not
 * be.
 */
export function steadyWidth(g, text) {
  const s = String(text)
  const digits = (s.match(/[0-9]/g) || []).length
  return g.measureText(s.replace(/[0-9]/g, '')).width + digits * digitWidth(g)
}

// A filled label on the price axis, the way both the crosshair and the last price
// are marked on any trading chart.
//
// The full width of the axis, whatever the price says. Fitting the box to its
// text was tried and is worse: the strip is a fixed width and the level pills
// begin where it ends, so a shorter box does not remove the space to the right
// of the number, it only stops painting it, which leaves the tag and the pill
// beside it with a gap between them. The space belongs to the axis, and the
// only way to be rid of it is to make the axis narrower.
//
// The text keeps its left inset for the same reason it always had it: it lands
// in the same column as the axis figures the tag is sliding past, and as the
// price a level pill shows when it opens.
export function tag(g, x, y, w, text, colour) {
  g.fillStyle = colour
  g.fillRect(x, y - 9, w, 18)
  g.fillStyle = inkOn(colour)
  g.textAlign = 'left'
  g.fillText(text, x + 7, y)
}

// What to print on a tag, given the colour the tag is painted in.
//
// This was `#fff`, which is right for most of what gets tagged and invisible for
// the rest. A drawing's tag takes the drawing's own colour, and drawings are
// light by design, T.draw is #d1d4dc and a selected one is #ffffff, so the
// price on the axis beside a horizontal line was white on white. The mono preset
// does the same thing to the take-profit tag, whose "up" is #e9e9e9.
//
// Decided from the colour rather than listed per palette, so a preset can put any
// colour on any tag and the text stays readable without knowing this exists.
export function inkOn(colour) {
  const l = luminance(colour)
  // Above the threshold the fill is light and wants dark ink. Both inks are the
  // palette's now rather than `T.bg` and a hard-coded white, see the note on
  // them in theme.js, and the chart colours dialog, where they are the one pair
  // of rows that is not a thing on the chart but the writing on the things.
  return l != null && l > 0.42 ? T.inkDark : T.inkLight
}

// Relative luminance, the sRGB one, so the threshold means the same thing on a
// green as it does on a grey. Hex and rgb() only: those are what the palettes and
// the fib levels are written in, and anything else falls through to null, which
// keeps the white it always had.
export function luminance(colour) {
  const rgb = parseColour(colour)
  if (!rgb) return null
  const lin = (v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
}

export function parseColour(colour) {
  if (typeof colour !== 'string') return null
  const s = colour.trim()
  // Three digits, six, or eight: six with an opacity after them, which is
  // ignored here, luminance is about the colour.
  const hex = s.match(/^#(?:([0-9a-f]{3})|([0-9a-f]{6})(?:[0-9a-f]{2})?)$/i)
  if (hex) {
    const h = hex[1] || hex[2]
    const w = h.length === 3
      ? [...h].map((ch) => parseInt(ch + ch, 16))
      : [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    return w
  }
  const rgb = s.match(/^rgba?\(([^)]+)\)$/i)
  if (rgb) {
    const parts = rgb[1].split(',').map((v) => parseFloat(v))
    if (parts.length < 3 || parts.some((v) => !isFinite(v))) return null
    return parts.slice(0, 3)
  }
  return null
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * The magnet: which of bar `i`'s open, high, low and close is nearest `price`.
 *
 * Null where there is no candle to pull to, past the newest bar or before the
 * oldest, so the caller keeps the pointer's own price there. Shared by the
 * anchor a click puts down and the crosshair, so the line the crosshair shows
 * is the price the click will use.
 */
export function nearestOHLC(bars, i, price) {
  if (!bars?.n || !(i >= 0 && i <= bars.n - 1)) return null
  let best = bars.close[i]
  for (const c of [bars.open[i], bars.high[i], bars.low[i], bars.close[i]]) {
    if (Math.abs(c - price) < Math.abs(best - price)) best = c
  }
  return best
}

// A signed number, where the sign is the information. `fmt` drops a leading plus,
// which is fine for a price and wrong for a distance from one.
export function fmtSigned(x, decimals) {
  return `${x >= 0 ? '+' : ''}${fmt(x, decimals)}`
}

// Axis values a human would pick: 1, 2, 2.5 or 5 times a power of ten.
export function niceTicks(lo, hi, target) {
  const raw = (hi - lo) / Math.max(1, target)
  if (!isFinite(raw) || raw <= 0) return []
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const norm = raw / mag
  const step = (norm >= 5 ? 5 : norm >= 2.5 ? 2.5 : norm >= 2 ? 2 : 1) * mag
  const out = []
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) out.push(p)
  return out
}

// Enough decimals to tell two gridlines apart, and no more.
//
// The step table this replaces stopped at three, which is fine down to about a
// dollar and useless below it: DOGEUSDT spans roughly 0.001 across a screen, so
// every label rounded to 0.084 or 0.085 and six gridlines carried three
// distinct numbers between them.
//
// Derived from the span instead. A span of 0.001 wants five places, 1000 wants
// none, and the +1 is the digit that actually distinguishes adjacent ticks.
export function priceDecimals(span) {
  if (!(span > 0)) return 2
  const d = Math.ceil(-Math.log10(span)) + 1
  return Math.min(8, Math.max(0, d))
}

// How many bars between time labels, so that labels never touch.
//
// This used to divide the bar count by a constant eight, which is right at one
// width and wrong at every other. Charts are not one width any more, a
// four-pane layout gives each about a third of the window, and eight labels
// across 600px overlapped into an unreadable run: "2026 214Aug 2026 215Aug".
//
// The count now comes from the pixels available. LABEL_PX is the width of the
// widest label the axis draws, "21 Aug 2026  14:40", plus a gap.
export function timeStep(count, stepMs, plotW) {
  const LABEL_PX = 132
  const slots = Math.max(2, Math.floor((plotW || 900) / LABEL_PX))
  const perLabel = Math.max(1, Math.round(count / slots))
  const nice = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440, 2880, 10080]
  for (const n of nice) if (n >= perLabel) return n
  return perLabel
}

// Numbers on an oscillator's axis, which run from 0.03 to eight figures of OBV.
export function compactNum(v) {
  if (!isFinite(v)) return ''
  const a = Math.abs(v)
  if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B'
  if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M'
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'k'
  if (a >= 10) return v.toFixed(0)
  if (a >= 1) return v.toFixed(1)
  return v.toFixed(3)
}

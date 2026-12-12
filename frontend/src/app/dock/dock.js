// The terminal's row of widgets, as data.
//
// The desk used to be a fixed grid: the rail, the charts, the book and the
// ticket, the watchlist if it was open, in that order and nowhere else. It is a
// row of widgets now, in whatever order the reader dragged them into, with the
// ledger fixed underneath. This file is the arithmetic of that row and nothing
// else, so it can be tested without a browser.
//
// A dock is an ordered array of columns, left to right. A column is a widget
// id, or widgets one under another sharing the column's height,
// `{ stack, sizes }`: the ids top to bottom and each one's share of the
// height. A laptop has room for the chart and four or so columns, not six,
// and a column of two is how the book and the trades both stay on the desk
// without the chart paying for it. One of each kind for now: a second order
// book would read the same market as the first.
//
// A gap is a place between columns, numbered from the left edge: gap 0 is
// before the first column, gap n is after the last.

/**
 * Every kind of widget there is. `removable: false` is the two a terminal
 * cannot do without: the chart, which carries the drawing rail with it, and
 * the ticket, which sizes every order aimed on the chart and so has to be on
 * screen whenever the chart is. Neither is in the add menu, both can be moved,
 * and neither shares a column: each wants the row's whole height.
 * The widths are the column's own: the floor is what its content
 * needs, the ceiling is where it is taking room off the chart to show space.
 * The chart has none, it takes what is left.
 *
 * The ticket's floor is the narrowest its percentage buttons and the available
 * figure still fit at, and it starts there so the chart keeps the room. Its
 * key is the one it had as a column inside the chart, so a width dragged then
 * is the width it comes back at.
 */
export const WIDGETS = {
  chart: { id: 'chart', title: 'Chart', icon: 'candles', removable: false },
  ticket: {
    id: 'ticket', title: 'Order ticket', brief: 'Ticket', icon: 'trade', removable: false,
    width: { key: 'tb.ticket.width.v2', min: 180, max: 300, initial: 180 },
  },
  book: {
    id: 'book', title: 'Order book', icon: 'book', removable: true,
    width: { key: 'tb.side.width.v1', min: 232, max: 400, initial: 300 },
  },
  trades: {
    id: 'trades', title: 'Trades', icon: 'tape', removable: true,
    width: { key: 'tb.trades.width.v1', min: 220, max: 360, initial: 260 },
  },
  funding: {
    id: 'funding', title: 'Funding & open interest', brief: 'Funding & OI', icon: 'funding', removable: true,
    width: { key: 'tb.funding.width.v1', min: 232, max: 400, initial: 264 },
  },
  wallets: {
    id: 'wallets', title: 'Wallets', icon: 'wallet', removable: true,
    width: { key: 'tb.wallets.width.v1', min: 260, max: 460, initial: 300 },
  },
}

/** The kinds the add menu offers, in the order it offers them. */
export const ADDABLE = ['book', 'trades', 'funding', 'wallets']

/** Whether widget `id` may share a column with others. See WIDGETS. */
export const stackable = (id) => Boolean(WIDGETS[id]?.removable)

/**
 * The narrowest the chart widget is drawn, rail included: under it the price
 * axis and the candles stop reading as a chart. The chart used to have no
 * floor, it took whatever the others left, and a desk of six widgets on a
 * laptop left it 208 pixels. Now the others give way first, each down to its
 * own floor (see dock.css), and past that the row scrolls sideways rather
 * than crush the chart.
 */
export const CHART_MIN = 480

/** The narrowest widget `id` is drawn. */
export function floorOf(id) {
  return id === 'chart' ? CHART_MIN : (WIDGETS[id]?.width?.min ?? 0)
}

// A column, whichever shape it is in.

/** The widget ids in a column, top to bottom. */
export const idsOf = (col) => (typeof col === 'string' ? [col] : col.stack)

/** Each widget's share of a column's height, top to bottom, summing to 1. */
export const sizesOf = (col) => (typeof col === 'string' ? [1] : col.sizes)

const even = (n) => Array.from({ length: n }, () => 1 / n)

/** The column `ids` make, with `sizes` where they make sense: one widget is a plain id again. */
function column(ids, sizes) {
  if (ids.length === 1) return ids[0]
  const ok = Array.isArray(sizes) && sizes.length === ids.length && sizes.every((s) => Number.isFinite(s) && s > 0)
  if (!ok) return { stack: ids, sizes: even(ids.length) }
  const sum = sizes.reduce((a, b) => a + b, 0)
  return { stack: ids, sizes: sizes.map((s) => s / sum) }
}

/** Every widget on the desk. */
export function dockIds(dock) {
  return dock.flatMap(idsOf)
}

/** Which column widget `id` is in, or -1. */
export function colIndex(dock, id) {
  return dock.findIndex((col) => idsOf(col).includes(id))
}

/** The narrowest a column is drawn: the widest floor in it. */
export function colFloor(col) {
  return Math.max(...idsOf(col).map(floorOf))
}

/** Whether a dock fits a row `room` wide, every column at its floor, `gap` between each two. */
export function fitsRow(dock, room, gap = 0) {
  const need = dock.reduce((sum, col) => sum + colFloor(col), 0) + gap * Math.max(0, dock.length - 1)
  return need <= room
}

/**
 * Whether widget `id` would fit into a row `room` pixels wide as a column of
 * its own, beside what is in `dock`, with every column at its floor and `gap`
 * between each two. The add menu offers only what fits, or a place in a
 * column already there: a column that does not fit would put the row past
 * the window.
 */
export function fits(dock, id, room, gap = 0) {
  return fitsRow(colIndex(dock, id) >= 0 ? dock : [...dock, id], room, gap)
}

// What a new account starts with, and what anybody signed out sees: the chart,
// the ticket against its right edge, and the book. The watchlist is not a
// widget: it opens from its button in the header, see WatchlistButton. A dock
// saved while it was one drops it, as normalizeDock drops any id it does not
// know.
export const DEFAULT_DOCK = ['chart', 'ticket', 'book']

/**
 * A stored dock made safe to draw: unknown ids and repeats dropped, what
 * cannot share a column taken out of one, and the chart and the ticket put
 * back if they went missing. The chart goes on the left of whatever is left,
 * which is where it was before anybody could move it, and the ticket straight
 * after it, which is where it was while it was a column inside the chart. A
 * dock saved before the ticket was a widget has none, so it comes back
 * looking the way it did. A column saved as tabs, `{ tabs }`, for the short
 * while they were tabs, comes back as a column of the same widgets.
 */
export function normalizeDock(raw) {
  if (!Array.isArray(raw)) return [...DEFAULT_DOCK]
  const seen = new Set()
  const out = []
  const take = (id) => typeof id === 'string' && WIDGETS[id] && !seen.has(id) && seen.add(id)
  for (const col of raw) {
    if (typeof col === 'string') {
      if (take(col)) out.push(col)
      continue
    }
    const ids = col && (Array.isArray(col.stack) ? col.stack : col.tabs)
    if (!Array.isArray(ids)) continue
    // Whatever cannot share a column comes out as a column of its own, after.
    const kept = []
    const sizes = []
    const alone = []
    ids.forEach((id, i) => {
      if (!take(id)) return
      if (stackable(id)) {
        kept.push(id)
        sizes.push(col.sizes?.[i])
      } else {
        alone.push(id)
      }
    })
    if (kept.length) out.push(column(kept, kept.length === ids.length ? sizes : null))
    out.push(...alone)
  }
  if (!seen.has('chart')) out.unshift('chart')
  if (!seen.has('ticket')) out.splice(out.indexOf('chart') + 1, 0, 'ticket')
  return out
}

/**
 * The dock a screen saved before widgets existed comes back as: the chart and
 * its ticket, and the book. Whether its watchlist column was open no longer
 * matters; the watchlist opens from the header.
 */
export function dockFromLegacy() {
  return normalizeDock(['chart', 'book'])
}

const clampGap = (dock, gap) => Math.max(0, Math.min(dock.length, Math.trunc(gap) || 0))

/**
 * The dock with the column holding `id` moved to `gap`. The gap is counted on
 * the dock as it was before the move, which is what the reader was looking at
 * when they let go. Returns the same array when nothing would change.
 */
export function moveTo(dock, id, gap) {
  const from = colIndex(dock, id)
  if (from < 0) return dock
  let to = clampGap(dock, gap)
  if (to === from || to === from + 1) return dock
  if (to > from) to -= 1
  const col = dock[from]
  const next = dock.filter((_, i) => i !== from)
  next.splice(to, 0, col)
  return next
}

/** The dock with a new `id` put into `gap`. One of each kind: a kind already there stays where it is. */
export function insertAt(dock, id, gap) {
  if (!WIDGETS[id] || colIndex(dock, id) >= 0) return dock
  const next = [...dock]
  next.splice(clampGap(dock, gap), 0, id)
  return next
}

/**
 * The dock without `id`, the widgets left in its column taking its share of
 * the height. The chart and the ticket are never taken off.
 */
export function removeWidget(dock, id) {
  const i = colIndex(dock, id)
  if (!WIDGETS[id]?.removable || i < 0) return dock
  const ids = idsOf(dock[i])
  if (ids.length === 1) return dock.filter((_, j) => j !== i)
  const at = ids.indexOf(id)
  const next = [...dock]
  next[i] = column(ids.filter((x) => x !== id), sizesOf(dock[i]).filter((_, j) => j !== at))
  return next
}

/**
 * The dock with the column holding `id` put into the column holding `target`,
 * just above or just below it (`where`), the column's height shared evenly
 * again. A widget not on the desk yet is added that way. Returns the same
 * array when either side cannot share a column, or they are one already.
 */
export function stackOnto(dock, id, target, where = 'below') {
  const to = colIndex(dock, target)
  if (to < 0 || !stackable(id) || !stackable(target)) return dock
  const from = colIndex(dock, id)
  if (from === to) return dock
  const moving = from < 0 ? [id] : idsOf(dock[from])
  if (!moving.every(stackable)) return dock
  const ids = [...idsOf(dock[to])]
  ids.splice(ids.indexOf(target) + (where === 'above' ? 0 : 1), 0, ...moving)
  const next = [...dock]
  next[to] = column(ids)
  return from < 0 ? next : next.filter((_, i) => i !== from)
}

/**
 * The dock with `id` taken out of its column, as a column of its own just
 * after it. The same array where it is alone already.
 */
export function detach(dock, id) {
  const i = colIndex(dock, id)
  if (i < 0 || typeof dock[i] === 'string') return dock
  const next = removeWidget(dock, id)
  next.splice(i + 1, 0, id)
  return next
}

/** The dock with the column holding `id` sharing its height as `sizes`, top to bottom. */
export function setSizes(dock, id, sizes) {
  const i = colIndex(dock, id)
  if (i < 0 || typeof dock[i] === 'string') return dock
  const next = [...dock]
  next[i] = column(idsOf(dock[i]), sizes)
  return next
}

/**
 * The gap the pointer is nearest, from the columns' rects left to right. Over
 * a column's left half is the gap before it, over its right half the gap after
 * it, so "left of the book" and "between the chart and the book" are both a
 * place the pointer can simply be.
 *
 * @param {{left: number, right: number}[]} rects
 * @param {number} x
 */
export function gapAt(rects, x) {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    if (x < (r.left + r.right) / 2) return i
  }
  return rects.length
}

/**
 * The gap of the row whose seam is under `x`, or null over a widget. `rects`
 * are the columns left to right, the carried one left out; `from` and `to` are
 * the row's own ends, so before the first column and after the last count as
 * seams too. A carried widget's empty place is part of the seam it sits in,
 * so over it the answer is where it already is.
 */
export function seamAt(rects, x, from, to) {
  for (let g = 0; g <= rects.length; g++) {
    const lo = g > 0 ? rects[g - 1].right : from
    const hi = g < rects.length ? rects[g].left : to
    if (x >= lo && x <= hi && hi > lo) return g
  }
  return null
}

/** Which way a widget's resize grip faces: toward the chart, which is what gives up the room. */
export function gripEdge(dock, id) {
  return colIndex(dock, id) < colIndex(dock, 'chart') ? 'right' : 'left'
}

/**
 * The dock as drawn with the ticket hidden: everything but the ticket. The
 * ticket is hidden from the desk, not taken off it, so the dock that is kept
 * still holds it, and a move made while it is hidden is put back into that
 * dock with withTicketFrom.
 */
export const withoutTicket = (dock) => dock.filter((col) => col !== 'ticket')

/**
 * `next`, a dock arranged with the ticket hidden, with the ticket put back
 * where it stood in `prev`: just right of the nearest column to its left that
 * is still there, or first when none is. A widget dragged while the ticket was
 * hidden leaves it beside the same neighbour, which for the default desk is
 * the chart.
 */
export function withTicketFrom(next, prev) {
  if (dockIds(next).includes('ticket')) return next
  const at = colIndex(prev, 'ticket')
  if (at < 0) return next
  for (let j = at - 1; j >= 0; j--) {
    for (const id of idsOf(prev[j])) {
      const k = colIndex(next, id)
      if (k >= 0) return [...next.slice(0, k + 1), 'ticket', ...next.slice(k + 1)]
    }
  }
  return ['ticket', ...next]
}

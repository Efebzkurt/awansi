// Every level that lives on the price scale, as a pill in the gutter.

import { T } from '../lib/theme'
import { PD_W, stackPills } from './layout.js'

/**
 * The pills that name a position's own levels, and which level each names.
 *
 * A press on one of these hides its level on this chart, and a second press
 * brings it back, rather than pinning a dotted line the way every other pill
 * does: the level already has a line, and a second one over it says nothing.
 * Two charts of one trade are often two questions, and the stop that matters
 * on the 1m is clutter on the daily.
 */
export const POSITION_PILLS = { 'pos.entry': 'entry', 'pos.tp': 'tp', 'pos.sl': 'sl' }

/**
 * Whether a level of the position is drawn on this chart. `hidden` holds the
 * pill keys pressed off, see POSITION_PILLS; `which` is 'entry', 'tp' or 'sl'.
 */
export const levelShown = (hidden, which) => !hidden?.has(`pos.${which}`)

/**
 * Whether the chart needs the strip beyond its price axis.
 *
 * Every pill scalePills makes is a reason, so this asks the same questions it
 * does. It used to ask only about the indicators and the session's levels,
 * and a chart with none of those on, a range chart, which has no session
 * levels, took no room for a strip while a position on it still drew its ENT,
 * TP and SL pills there: past the edge of the canvas, a sliver of each.
 */
export function wantsStrip({ sessionRows, showVwap, indicators, position, resting }) {
  if (sessionRows?.length > 0 || showVwap) return true
  const on = (k) => !!indicators?.[k]?.on
  if (['ma1', 'ma2', 'ma3', 'bb', 'don', 'kc', 'st', 'ichi'].some(on)) return true
  if (position && (position.entry > 0 || position.tp > 0 || position.sl > 0)) return true
  return (resting || []).some((o) => (o.price || o.trigger_price || 0) > 0)
}

/** The set with `key` pressed: taken out if it was in, put in if it was not. */
export function toggled(set, key) {
  const next = new Set(set)
  if (!next.delete(key)) next.add(key)
  return next
}

/**
 * Every level that lives on the price scale, as a pill in the gutter.
 *
 * One function for the painter and the hit test both, so what you can point at
 * is exactly what you can see.
 *
 * A level outside the visible range is pinned to the edge it went past and
 * marked with a caret rather than dropped. Dropping it was the first version
 * and it was wrong in a way that only shows up while you are working: zoom in
 * on a move and the levels you zoomed in to trade against are the ones that
 * vanish. The caret is what keeps a pinned pill honest, it says "this is
 * below you", not "this is here", and hovering it still reads the true
 * price.
 *
 * Names are short because the strip is 40px. The abbreviation for a moving
 * average is its kind and its period, E21 and S200, which is what a trader
 * calls it anyway.
 */
export function scalePills({
  bars, vwap, vwapColour, ind, indicators, sessionRows,
  position, entryDrag, resting, plot, priceW, toY,
}) {
  const rows = []
  const at = (values) => (values && bars.n ? values[bars.n - 1] : NaN)

  if (vwap && vwap.vwap) {
    rows.push(['vwap', 'VWAP', vwap.vwap[bars.n - 1 - vwap.from], vwapColour || T.vwap])
  }
  for (const ma of ind.mas) {
    const c = indicators?.[ma.key]
    const short = `${(c?.kind || 'e')[0].toUpperCase()}${c?.period ?? ''}`
    rows.push([ma.key, short, at(ma.values), ma.colour || T.dim])
  }
  if (ind.bb) {
    const colour = indicators?.bb?.colour || T.dim
    rows.push(['bb.up', 'BB+', at(ind.bb.up), colour])
    rows.push(['bb.lo', 'BB-', at(ind.bb.lo), colour])
  }
  if (ind.don) {
    const colour = indicators?.don?.colour || T.dim
    rows.push(['don.up', 'DC+', at(ind.don.up), colour])
    rows.push(['don.lo', 'DC-', at(ind.don.lo), colour])
  }
  if (ind.kc) {
    const colour = indicators?.kc?.colour || T.dim
    rows.push(['kc.up', 'KC+', at(ind.kc.up), colour])
    rows.push(['kc.lo', 'KC-', at(ind.kc.lo), colour])
  }
  if (ind.st) {
    const up = ind.st.dir[bars.n - 1] === 1
    rows.push(['st', 'ST', at(ind.st.line), up ? T.up : T.down])
  }
  if (ind.ichi) {
    // At the live bar, which for the spans means the cloud under it, the
    // values computed a displacement ago. The same reading TradingView's
    // legend gives for a shifted plot.
    const c = indicators?.ichi || {}
    rows.push(['ichi.tk', 'TK', at(ind.ichi.tenkan), c.colour || T.dim])
    rows.push(['ichi.kj', 'KJ', at(ind.ichi.kijun), c.colourBase || T.dim])
    rows.push(['ichi.sa', 'SA', at(ind.ichi.spanA), T.up])
    rows.push(['ichi.sb', 'SB', at(ind.ichi.spanB), T.down])
  }
  // The session's levels, prior day, week and month, today's open, the
  // pivots. Built in chart/lib/levels.js from the venue's own candles.
  rows.push(...sessionRows)

  // Where the money goes on, in the same strip.
  //
  // An indicator that scrolled off the top of the chart still names itself
  // out here, and a level with an order behind it is the one you least want
  // to lose sight of: the entry is the price the whole trade is measured
  // from. It was drawn on the chart and tagged on the axis and both of those
  // stop at the edge of the visible range, so zooming in on a move took the
  // entry off the screen entirely, and the reading that matters at that
  // moment is how far the market has come from it.
  //
  // The pill answers that without giving the price back: the caret says
  // which way the level lies, the hover says what it is, and a click pins
  // the dotted line the same way it does for a moving average.
  //
  // In the colour its line is drawn in, so the strip agrees with the chart
  // about which state this entry is in, white while it is only proposed or
  // resting, blue once it has filled.
  //
  // At the carried price while it is being dragged, for the reason the axis
  // tag is: a level being moved that reads its old price anywhere on this
  // chart is two claims about one line.
  const entryOn = entryDrag > 0 && position?.pending ? entryDrag : position?.entry
  if (position && entryOn > 0) {
    rows.push(['pos.entry', 'ENT', entryOn,
               position.pending ? T.entry : T.entryFilled])
  }
  // The target and the stop beside it, for the same reason and in the colours
  // their lines are drawn in: zoomed in on the entry, they are the two levels
  // that go off the screen first, and they are what the trade ends at.
  if (position?.tp > 0) rows.push(['pos.tp', 'TP', position.tp, T.bid])
  if (position?.sl > 0) rows.push(['pos.sl', 'SL', position.sl, T.ask])

  // And every other order waiting on this market.
  //
  // These are the stubs at the right edge, which are already a compromise
  // about how much ink an unbounded set may take, and a stub is clipped to
  // the plot, so an order resting above the visible range is an order the
  // chart does not mention at all. Out here it costs three characters and
  // keeps its place in the stack, which is what makes a limit fifty
  // gridlines up findable without zooming out to look for it.
  //
  // Named by side rather than by type. The strip is 40px and "SELL" fills
  // it; which of a limit and a stop it is follows from where it sits against
  // the market, and the hover gives the price that decides that.
  for (const o of resting || []) {
    const at = o.price || o.trigger_price || 0
    if (!(at > 0)) continue
    const long = o.side === 'buy'
    rows.push([`ord.${o.venue_order_id || o.coid || ''}`, long ? 'BUY' : 'SELL',
               at, long ? T.bid : T.ask])
  }

  const top = plot.y + 9
  const bottom = plot.y + plot.h - 9
  const out = []
  for (const [key, label, price, colour] of rows) {
    if (!isFinite(price)) continue
    // raw is where the level actually is, and may be off the chart. Where the
    // box goes is stackPills's answer, in chart/layout.js.
    out.push({ key, label, price, colour, raw: toY(price),
               x: plot.x + plot.w + priceW, w: PD_W })
  }
  return stackPills(out, top, bottom)
}

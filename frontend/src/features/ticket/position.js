// The arithmetic of a position on the chart.
//
// Every position this file describes is one an exchange is holding. It used to
// describe two kinds, a real one and a simulated one drawn in the same
// colours, and the simulated half is gone, along with everything that opened,
// filled and closed one in the browser. What is left is the maths a chart needs
// to draw levels and say what they are worth: no state, no storage, nothing
// that decides anything happened.

import { atrAt, ATR_PERIOD } from './atr.js'
import { VENUE_MARKED } from '../../shared/lib/venues.js'

// Where a target and a stop are first offered, in ATR.
//
// ATR rather than a percentage for the reason the rest of the codebase uses it:
// the number means the same thing at $7k and at $126k BTC, and it moves with
// how much this market is actually ranging today. A flat 1% stop is a different
// trade in a quiet week than in a violent one, while 1.5 ATR is the same trade
// in both.
//
// 1.5 out and 3 back is 2R, which is only a starting point, these are drawn
// dashed and are not orders until they are dragged, which is when they are sent.
export const SL_ATR = 1.5
export const TP_ATR = 3.0

// Used when there is not enough history to warm an ATR, which happens only on a
// series shorter than the warm-up.
const FALLBACK_FRACTION = 0.002

/**
 * Where to first offer the two levels on a position that has none.
 *
 * A proposal, and the caller must mark it as one. A position with no stop is an
 * ordinary state, a market order leaves one, and the danger is not that the
 * chart offers a place to put one, it is a chart that draws the offer as though
 * the exchange were holding it.
 */
export function proposeLevels(bars, side, entry) {
  if (!bars || !isFinite(entry) || entry <= 0) return { tp: 0, sl: 0 }

  // The forming bar's high and low are still moving, so an ATR that includes it
  // changes between one frame and the next. The last closed bar is the last one
  // whose range is a fact.
  const last = (bars.formingIndex != null ? bars.formingIndex : bars.n) - 1
  const measured = atrAt(bars, last, ATR_PERIOD)
  const unit = isFinite(measured) && measured > 0 ? measured : entry * FALLBACK_FRACTION
  const dir = side === 'long' ? 1 : -1

  return {
    tp: entry + dir * TP_ATR * unit,
    sl: entry - dir * SL_ATR * unit,
  }
}

/**
 * Where the entry ends up if this order fills into a position already open.
 *
 * The one piece of arithmetic that makes a second entry legible. An exchange
 * holds one position per market, so a second fill does not sit beside the
 * first: both are netted into a single position whose entry is the average of
 * the two, weighted by size. Short 1 at 100,000 and 1 more at 102,000 and the
 * exchange holds 2 at 101,000. The prices you actually paid are gone.
 *
 * Drawn before it happens rather than after, because 101,000 is the line that
 * survives the fill. The order's own line at 102,000 dies the moment it fills,
 * and a chart that shows only the dying line has to teleport the surviving one
 * into a place the reader was never shown.
 *
 * A projection, and the caller must draw it as one: a limit that only half
 * fills blends to a different number.
 *
 * Zero when there is nothing to blend with, which is the ordinary case of a
 * first entry, and `heldEntry` when there is nothing being added.
 */
export function blendEntry(heldQty, heldEntry, addQty, addPrice) {
  const held = Math.abs(heldQty)
  if (!(held > 0) || !(heldEntry > 0)) return 0
  const add = Math.abs(addQty)
  if (!(add > 0) || !(addPrice > 0)) return heldEntry
  return (held * heldEntry + add * addPrice) / (held + add)
}

/**
 * The exit an order against the open position is, or null when it is not one.
 *
 * One-way mode holds one position per market, so an order on the other side of
 * it is a close, but only for as long as the position is there: stopped out
 * first, or sized past it, a plain order on that side opens the opposite
 * position instead. So an exit goes reduce-only, and never bigger than what is
 * open.
 *
 * `open` is the venue's position, side 'buy' or 'sell'; `side` is the order's,
 * 'long' or 'short'. `size` is in quote currency, and none takes the whole
 * position. The answer is in base units, the position's own, so a whole close
 * is exactly the position rather than a dollar figure turned back into a
 * quantity at some other price.
 */
export function exitFor(open, side, size, price) {
  const whole = Math.abs(open?.qty || 0)
  if (!(whole > 0) || !(price > 0)) return null
  if ((open.side === 'buy' ? 'long' : 'short') === side) return null
  return { qty: size > 0 ? Math.min(size / price, whole) : whole }
}

/**
 * Whether a plan staged as an exit has lost the position it was closing.
 *
 * Whether an order is an exit is decided again when it is sent, from the
 * position open then. So a close staged against a long, left on the chart
 * while the long was stopped out, went out as a short: a new position, sized
 * from the ticket, reduce-only no longer, with levels proposed for it. Found
 * live with a DOGEUSDT stop that filled under a staged limit close. A plan
 * staged as an exit is only ever sent as one.
 *
 * `plan` is the staged order, carrying `exit` when it was staged against a
 * position; `open` is the venue's position now.
 */
export function exitLost(plan, open) {
  return Boolean(plan?.exit) && !exitFor(open, plan.side, 0, plan.entry)
}

/**
 * An open position carried to a newer mark than the one it came with.
 *
 * The account stream sends a position only when the position changes, so its
 * mark and PnL sat still between polls while the market's own feed was sending
 * the venue's mark every second. The venue's PnL stays the figure shown, with
 * whatever it holds beyond entry and mark: only the part a move in the mark
 * makes is added, the new mark less the one it was priced at, times the size.
 *
 * `position` is as the wire sends it, side 'buy' or 'sell'. `funding` is that
 * market's funding record, whose mark is the venue's. The position comes back
 * unchanged when there is no mark, or none newer than its own, or it came with
 * no mark to move from.
 */
export function atLiveMark(position, funding) {
  // The venue's own figure already moves with the venue's own mark.
  if (VENUE_MARKED.has(position?.venue)) return position
  const mark = funding?.mark
  if (!(mark > 0) || !(position?.mark > 0)) return position
  if ((funding.at_ms || 0) < (position.at_ms || 0)) return position
  if (mark === position.mark) return position
  const dir = position.side === 'buy' ? 1 : -1
  return {
    ...position,
    mark,
    upnl: (position.upnl || 0) + (mark - position.mark) * Math.abs(position.qty) * dir,
  }
}

// What the position is worth at `price`, in the three units that answer
// different questions: R is "how many stops of profit", which is the only one
// that compares across trades; percent is what the move was; absolute is per
// unit of the asset.
export function positionPnl(p, price) {
  const dir = p.side === 'long' ? 1 : -1
  const move = (price - p.entry) * dir
  const risk = Math.abs(p.entry - p.sl)
  return {
    abs: move,
    pct: (move / p.entry) * 100,
    r: risk > 0 ? move / risk : NaN,
  }
}

// Reward to risk as the levels currently stand, the number that says whether
// the trade is worth taking before it says anything about whether it worked.
export function rewardRisk(p) {
  const risk = Math.abs(p.entry - p.sl)
  return risk > 0 ? Math.abs(p.tp - p.entry) / risk : NaN
}

/**
 * The band an order occupies on a chart, in pixels.
 *
 * A trade is not three lines, it is the space between them. Aiming at one is
 * how you cancel it or close it from the chart, and asking for a few pixels of
 * accuracy on a line is asking for it at the moment it is least likely to be
 * there, so the target is the whole span, with the entry inside it.
 *
 * Levels at zero are levels that do not exist: an order with no stop spans its
 * entry alone, and the padding is then the whole of it, which is the same
 * answer "is the pointer on this line" would have given.
 *
 * Pure, and given `toY` rather than reaching for a scale, so it can be checked
 * without a canvas. Null when there is nothing to span.
 */
export function levelSpan(levels, toY, pad = 0) {
  const ys = levels.filter((level) => level > 0).map(toY)
  if (!ys.length) return null
  return { top: Math.min(...ys) - pad, bottom: Math.max(...ys) + pad }
}

/**
 * Where the target and the stop are drawn while one of them is in the hand.
 *
 * The carried one is wherever the hand is, on either side of the entry or the
 * market. It used to stop at the wrong side and wait there until the hand came
 * back, which refused the level before it was let go of: a short's stop pulled
 * below the market stuck at the market and gave no reason. The refusal belongs
 * to the release, which checks the price against wrongSide and says what is
 * wrong with it, and the line goes back to where the venue holds it. See
 * commitLevel in useLevelEdits.js.
 *
 * `drag` is { which, price } or null. The other level is always where it is.
 */
export function carriedLevels(p, drag) {
  const at = drag && drag.price > 0 ? drag.price : 0
  return {
    tp: drag?.which === 'tp' && at ? at : p.tp,
    sl: drag?.which === 'sl' && at ? at : p.sl,
  }
}

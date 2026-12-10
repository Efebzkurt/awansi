// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { fmt, formatTime } from '../../../../shared/lib/format.js'
import { barTime } from '../../../market/series.ts'
import { nearestOHLC, tag, steadyWidth } from '../geometry.js'
import { TIME_H } from '../layout.js'
import { candleColumns } from './candles.js'
import { crisp } from '../../lib/crisp.js'

/**
 * Where the crosshair's horizontal goes and the price its tag reads: the
 * pointer's, or with the magnet on the candle price nearest it.
 */
export function crosshairAt(S) {
  const { bars, plot, toY, toPrice, cursor, magnet = false } = S
  const own = { y: cursor.y, price: toPrice(cursor.y) }
  if (!magnet || cursor.y > plot.y + plot.h) return own
  const best = nearestOHLC(bars, Math.floor(cursor.i), own.price)
  return best == null ? own : { y: toY(best), price: best }
}

export function paintCrosshair(g, S) {
  const {
    bars,
    size,
    plot,
    bw,
    toX,
    priceW,
    dp,
    cursor,
    entryDrag,
    levelDrag,
    aiming = null,
    dpr = 1,
  } = S

  // --- crosshair ---
  //
  // Not while a level is in the hand.
  //
  // The crosshair answers "what is under the pointer" for a pointer that is
  // reading the chart. A pointer carrying a stop is not reading it, it is
  // placing something, and the thing it is placing already draws both of the
  // marks the crosshair would add: a rule straight across the plot at the price
  // being chosen, and a filled tag on the axis saying what that price is. Two
  // horizontals a pixel apart, one dotted grey and one the level's own colour,
  // and two tags stacked in the same slot of the axis, all of it saying the
  // one thing the hand already knows, over the candles the level is being
  // placed against.
  //
  // The vertical goes with it. Dragging a level is a decision about price, and
  // a time cursor tracking sideways through it is answering a question nobody
  // asked while the answer to the one they did ask is buried under it.
  //
  // Nor while a target or a stop follows the cursor, for the same reason: that
  // level is the line at the pointer, and a grey dotted rule laid over it is a
  // second line saying the same price.
  if (cursor && cursor.inPlot && !levelDrag && !entryDrag && !aiming) {
    // With the magnet on, the rule sits on the price a click would anchor to,
    // the nearest of the candle's four, and the tag reads that price. Only in
    // the price pane and only over a candle: past the newest bar a click keeps
    // the pointer's price, so the crosshair does too.
    const { y, price } = crosshairAt(S)
    g.save()
    // Faint, and finer dashes than the rest of the chart's dotted work.
    //
    // Every other dashed horizontal here is a claim, a level nobody has sent,
    // a liquidation price, a reading aid switched on deliberately, and they
    // are all drawn in a colour at full strength because they are all things to
    // be read. The crosshair is not a thing on the chart, it is where the mouse
    // happens to be, and at the same weight as a stop it competed with the
    // levels it was there to help measure. Two ticks of ink every seven pixels
    // at a little under half strength is enough to follow a price across to the
    // axis and not enough to be mistaken for something the market or an order
    // put there. The two tags it drops on the axes keep their full strength:
    // those are the readout, and the readout is the point of it.
    g.globalAlpha = 0.45
    g.setLineDash([2, 5])
    g.strokeStyle = T.cross
    const c = crisp(g, y, 1)
    g.lineWidth = c.width
    g.beginPath()
    g.moveTo(plot.x, c.at)
    g.lineTo(plot.x + plot.w, c.at)
    g.stroke()

    // Down the middle of the candle, placed by the same arithmetic the candle
    // is. The candles are laid out in device pixels and this used to round to
    // a CSS pixel and let the canvas scale it, so the two disagreed by up to a
    // pixel, more on a scaled display: invisible beside a wide candle, plainly
    // off centre beside a thin one, which is why it looked right zoomed in and
    // wrong zoomed out. Drawn the width of the wick, so it covers exactly the
    // wick's column rather than straddling it.
    const col = candleColumns(toX(Math.floor(cursor.i)) + bw / 2, 1, dpr)
    const snapped = (col.wickLeft + col.wickW / 2) / dpr
    g.lineWidth = col.wickW / dpr
    g.beginPath()
    g.moveTo(snapped, plot.y)
    g.lineTo(snapped, plot.y + plot.h)
    g.stroke()
    g.restore()

    tag(g, plot.x + plot.w, y, priceW, fmt(price, dp), T.panel2)
    // Time tag under the crosshair.
    const label = formatTime(barTime(bars, Math.floor(cursor.i)),
                             bars.step ? bars.step < 86400000 : true)
    // Steady, for the same reason the price tag is: a clock whose box changes
    // width as the minute rolls over reads as the chart flinching.
    const w = steadyWidth(g, label) + 14
    g.fillStyle = T.timeTag
    g.fillRect(snapped - w / 2, size.h - TIME_H, w, TIME_H)
    g.fillStyle = T.bright
    g.textAlign = 'center'
    g.fillText(label, snapped, size.h - TIME_H / 2)
  }
}

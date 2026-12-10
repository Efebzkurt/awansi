// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T, candleUp } from '../../lib/theme'

export function paintSeams(g, S) {
  const {
    bars,
    plot,
    firstVisible,
    lastVisible,
    toX,
  } = S

  // --- seams ---
  //
  // A range bar marked as following a gap is one whose tape does not join the
  // bar before it: the feed reconnected, or the history behind it was
  // reconstructed from candles and this is where the real prints begin. The
  // x-axis of a range chart is bar number, so a hole in it takes up no width
  // and there is nothing else on the chart that could show it.
  //
  // Drawn behind the candles and dim: it is a note about the drawing rather
  // than something read off it, and a bright line here would compete with the
  // price. Only range series ever carry these, see internal/candles.
  if (bars.gaps && bars.gaps.size) {
    g.save()
    g.strokeStyle = T.line
    g.globalAlpha *= 0.9
    g.lineWidth = 1
    g.setLineDash([3, 4])
    for (const i of bars.gaps) {
      if (i < firstVisible || i > lastVisible) continue
      const x = Math.round(toX(i)) + 0.5
      if (x < plot.x || x > plot.x + plot.w) continue
      g.beginPath()
      g.moveTo(x, plot.y)
      g.lineTo(x, plot.y + plot.h)
      g.stroke()
    }
    g.restore()
  }
}

// Where one candle's wick and body sit across the screen, in device pixels.
//
// Snapped here rather than in CSS pixels. The canvas is scaled by
// devicePixelRatio, so a whole CSS pixel at 125% or 150% is a fraction of a
// device pixel, and the wick smeared across two columns while the body's edges
// rounded somewhere else.
//
// The body takes the wick's parity. Two widths snapped on their own share a
// centre only when both are odd or both are even; a 6px body on a 1px wick is
// two pixels of body one side and three the other, which is what made wicks
// look off-centre at some zooms and not others.
export function candleColumns(cx, bodyW, dpr) {
  const wickW = Math.max(1, Math.floor(dpr))
  const wickLeft = Math.round(cx * dpr - wickW / 2)
  let w = Math.max(wickW, Math.round(bodyW * dpr))
  if ((w - wickW) % 2) w -= 1
  return { wickLeft, wickW, bodyLeft: wickLeft - (w - wickW) / 2, bodyW: w }
}

/**
 * How wide a candle's body is, in device pixels, in a slot `bw` CSS pixels
 * wide.
 *
 * The curve TradingView's own charts use (lightweight-charts'
 * optimalCandlestickWidth). Zoomed out, a candle takes its whole slot and the
 * next one starts where it ends; from 2.5px to 4px it is a fixed 3px; past
 * that the share eases from all of the slot to four fifths of it as the chart
 * is zoomed in. A flat 72% used to hold at every zoom, which zoomed right out
 * left a quarter of every slot empty ground: the same colours as TradingView
 * and half the ink, so the chart looked thin and grey beside theirs.
 */
export function candleBody(bw, dpr = 1) {
  const slot = Math.floor(bw * dpr)
  if (bw >= 2.5 && bw <= 4) return Math.max(Math.floor(dpr), Math.min(slot, Math.floor(3 * dpr)))
  const share = 1 - (0.2 * Math.atan(Math.max(4, bw) - 4)) / (Math.PI / 2)
  return Math.max(Math.floor(dpr), Math.min(slot, Math.floor(bw * share * dpr)))
}

/**
 * How a candle is drawn at a body width of `bodyW` CSS pixels, from zoomed in
 * to zoomed right out.
 *
 *   'bordered'  a body with a darker outline and a wick in the outline's
 *               colour, from 4px
 *   'solid'     the body and the wick both in the fill colour, below that
 *
 * Below 4px the darker shade goes altogether. It is a border colour, chosen to
 * sit against the fill, and alone on the ground it is the faintest thing on
 * the chart: a zoomed-out chart whose wicks were drawn in it read as grey
 * lines with a little colour between them. TradingView draws a narrow candle
 * in one colour, and so does this.
 */
export function candleStyle(bodyW) {
  return bodyW >= 4 ? 'bordered' : 'solid'
}

export function paintCandles(g, S) {
  const {
    bars,
    plot,
    bw,
    dpr = 1,
    firstVisible,
    lastVisible,
    toX,
    toY,
  } = S

  // --- candles ---
  // Most of the slot, all of it zoomed out, with no ceiling on it. See
  // candleBody.
  //
  // There used to be a 22px cap. Zoomed right in, a slot is about seventy pixels
  // wide, so the cap stopped the body growing while the gap either side kept going,
  // twenty-two pixels of candle in fifty-one pixels of air.
  const bodyW = candleBody(bw, dpr) / dpr
  // Below 4px the borders go: they are a darker shade of the body, and at this
  // width they stop being a shade and start being the whole candle, a 3px body
  // with a 1px outline on each side is one pixel of fill. See candleStyle.
  const bordered = candleStyle(bodyW) === 'bordered'
  // Painted in device pixels, see candleColumns. Filled rectangles rather than
  // strokes, so nothing straddles a pixel edge and nothing is antialiased.
  g.save()
  g.setTransform(1, 0, 0, 1, 0, 0)
  const dy = (p) => Math.round(toY(p) * dpr)
  for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
    const cx = toX(i) + bw / 2
    if (cx < plot.x - bw || cx > plot.x + plot.w + bw) continue
    const up = candleUp(bars, i)
    const c = candleColumns(cx, bodyW, dpr)

    // The candle still forming is drawn exactly like every finished one. An
    // earlier version outlined it instead, to say "not final yet", but nothing
    // else on a trading chart is hollow, so it read as a rendering fault rather
    // than as information. The live price line and the OHLC readout already say
    // which candle is current, and they say it without making the newest candle
    // the odd one out.
    const hi = dy(bars.high[i])
    const fill = up ? T.up : T.down
    g.fillStyle = bordered ? (up ? T.upBorder : T.downBorder) : fill
    g.fillRect(c.wickLeft, hi, c.wickW, Math.max(1, dy(bars.low[i]) - hi))

    // Both edges rounded on their own, and the height taken as the difference.
    //
    // Rounding the top and then rounding the *height* made the far edge land on
    // round(near) + round(far - near), which is not round(far): the two roundings
    // disagree by a pixel depending on where between two pixels the moving edge
    // sits. On the bar still forming that is visible, the close moves, and the
    // open edge, which has not changed since the bar started, twitches with it.
    const yo = dy(bars.open[i])
    const yc = dy(bars.close[i])
    const top = Math.min(yo, yc)
    const h = Math.max(c.wickW, Math.max(yo, yc) - top)
    // The border is the whole body in the border colour with the fill laid
    // inside it, one wick's width in from every edge.
    const b = c.wickW
    if (bordered) g.fillRect(c.bodyLeft, top, c.bodyW, h)
    g.fillStyle = fill
    if (!bordered) g.fillRect(c.bodyLeft, top, c.bodyW, h)
    else if (c.bodyW > 2 * b && h > 2 * b) g.fillRect(c.bodyLeft + b, top + b, c.bodyW - 2 * b, h - 2 * b)
  }
  g.restore()
}

// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T, candleUp } from '../../lib/theme'
import { fmt } from '../../../../shared/lib/format.js'
import { tag } from '../geometry.js'
import { crisp } from '../../lib/crisp.js'

export function paintLivePrice(g, S) {
  const {
    bars,
    plot,
    toY,
    priceW,
    dp,
    live,
    closeIn,
    livePinned,
  } = S

  // --- live price ---
  //
  // The tag on the axis, and a line only when somebody asks for one. The line that
  // used to run with it all the time said the same thing a second time, across the
  // whole width of the chart, over the candles, and the newest candle is already at
  // the live price by definition. What it did do was cross every drawing on the
  // chart at a height that changes each tick.
  //
  // Asked for, it is the reading aid a pinned level is: price measured against
  // something far to the left of the newest candle. So it is drawn the way those
  // are, dotted and clipped to the plot, see levelStrip.js, and in the tag's colour
  // so the line and the box that switched it on read as one thing.
  const livePrice = live?.snap?.price
  if (livePrice && live.status !== 'off') {
    const y = toY(livePrice)
    if (y >= plot.y && y <= plot.y + plot.h) {
      const fresh = live.status === 'live'
      // The tag takes the colour of the candle it belongs to, decided by the same
      // rule that colours the candle, so the two can never disagree about which way
      // the bar is going. A stale feed drops to grey instead: a price that has
      // stopped arriving must not keep asserting a direction.
      const colour = fresh
        ? (candleUp(bars, bars.formingIndex ?? bars.n - 1) ? T.up : T.down)
        : T.dim
      if (livePinned) {
        const c = crisp(g, y, 1)
        const ly = c.at
        g.save()
        g.beginPath()
        g.rect(plot.x, plot.y, plot.w, plot.h)
        g.clip()
        g.lineWidth = c.width
        g.setLineDash([2, 4])
        g.strokeStyle = colour
        g.beginPath()
        g.moveTo(plot.x, ly)
        g.lineTo(plot.x + plot.w, ly)
        g.stroke()
        g.restore()
      }
      tag(g, plot.x + plot.w, y, priceW, fmt(livePrice, dp), colour)

      // How long this bar has left, while the pointer is on the tag above it.
      // Chart.jsx decides whether there is an answer and what it says; this
      // only has to put it where the price it belongs to is. Below by one box,
      // or above when the price is near the floor and there is no room.
      if (closeIn) {
        const below = y + 19 <= plot.y + plot.h - 9
        tag(g, plot.x + plot.w, below ? y + 19 : y - 19, priceW, closeIn, T.panel2)
      }
    }
  }
}

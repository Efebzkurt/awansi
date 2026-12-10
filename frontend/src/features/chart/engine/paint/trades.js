// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { barIndexAt } from '../../lib/barindex'
import { fmtSigned } from '../geometry.js'
import { crisp } from '../../lib/crisp.js'

export function paintClosedTrades(g, S) {
  const {
    bars,
    plot,
    bw,
    firstVisible,
    lastVisible,
    toX,
    toY,
    trades,
  } = S

  // --- closed trades ---
  //
  // Each one's levels span only the bars it was open for, so a finished trade reads
  // as an interval on the chart rather than as three more lines running off both
  // edges. Where it sat is half of what a review is looking at; a full-width line
  // would say it applied to the whole session.
  if (trades && trades.length) {
    g.save()
    g.beginPath()
    g.rect(plot.x, plot.y, plot.w, plot.h)
    g.clip()
    for (const t of trades) {
      const i0 = barIndexAt(bars, t.openedAt)
      const i1 = barIndexAt(bars, t.closedAt)
      if (i1 < firstVisible - 1 || i0 > lastVisible + 1) continue

      const x0 = toX(i0) + bw / 2
      const x1 = Math.max(toX(i1) + bw / 2, x0 + 1)   // a trade closed in its own bar
      const seg = (price, colour, width) => {
        g.strokeStyle = colour
        const c = crisp(g, toY(price), width)
        g.lineWidth = c.width
        g.beginPath()
        const y = c.at
        g.moveTo(x0, y)
        g.lineTo(x1, y)
        g.stroke()
      }
      seg(t.tp, T.pastUp, 1)
      seg(t.sl, T.pastDown, 1)
      seg(t.entry, T.pastEntry, 1)

      // The two ends, so the interval has a start and a stop rather than just
      // stopping. The exit carries the colour of the result.
      const won = t.r >= 0
      g.fillStyle = T.pastEntry
      g.fillRect(x0 - 1, toY(t.entry) - 3, 3, 7)
      g.fillStyle = won ? T.up : T.down
      g.fillRect(x1 - 1, toY(t.exit) - 3, 3, 7)

      // Labelled only when there is room, or overlapping trades stack their
      // captions into an unreadable pile.
      if (x1 - x0 > 44) {
        g.fillStyle = won ? T.up : T.down
        g.textAlign = 'right'
        g.fillText(`${fmtSigned(t.r, 2)}R`, x1 - 3, toY(t.exit) - 9)
      }
    }
    g.restore()
    g.textAlign = 'left'
  }
}

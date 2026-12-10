// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { fmt } from '../../../../shared/lib/format.js'
import { clamp } from '../geometry.js'
import { STUB_W } from '../layout.js'
import { crisp } from '../../lib/crisp.js'

export function paintRestingOrders(g, S) {
  const {
    plot,
    toY,
    dp,
    resting,
    cursor,
    highlightID,
    legendRef,
  } = S

  // --- other resting orders ---
  //
  // Everything else waiting on this market, which is unbounded: nothing stops
  // you resting ten limits on one symbol. Before this they were not drawn at
  // all, the chart took the first entry it found and the rest existed only
  // in the blotter, so the two panels disagreed about what was out there.
  //
  // Drawn as marks against the axis rather than as rules across the chart,
  // and that is the whole idea. A full-width line is the loudest thing this
  // chart can say and there is only room for a few: the position, its target,
  // its stop and its liquidation, which the exchange caps at one set per
  // market. Ten more would be ten more strips of tape over the candles.
  //
  // So the unbounded set gets bounded ink. Each order is a short stub at the
  // right edge at its own price, in its own side's colour, with its size on
  // it, ten of them cost ten small marks near the axis and nothing across
  // the middle. Point at one, or at its row in the blotter, and it becomes
  // the full line with its label, for as long as you are asking.
  if (resting?.length) {
    g.save()
    g.beginPath()
    g.rect(plot.x, plot.y, plot.w, plot.h)
    g.clip()

    for (const o of resting) {
      const at = o.price || o.trigger_price || 0
      if (!(at > 0)) continue
      const y = toY(at)
      if (y < plot.y || y > plot.y + plot.h) continue
      const long = o.side === 'buy'
      const colour = long ? T.bid : T.ask
      const id = o.venue_order_id || o.coid || ''
      // Under the pointer, or under the pointer's row in the list below.
      //
      // Six pixels either side rather than the two the mark is thick. A line
      // is not something a pointer can be asked to land on, and the stubs sit
      // far enough apart that a band this wide still picks exactly one, two
      // orders a pixel apart in price are two marks drawn on top of each
      // other, and neither of them is reachable at any tolerance.
      const near = cursor
        && cursor.x >= plot.x + plot.w - STUB_W - 8
        && Math.abs(cursor.y - y) <= 6
      const lit = near || (!!highlightID && id === highlightID)

      if (lit) {
        // Promoted. Dashed, because it is still a price nothing has traded
        // at, the same distinction the resting entry above is drawn with.
        g.save()
        g.setLineDash([5, 4])
        g.strokeStyle = colour
        const c = crisp(g, y, 1)
        g.lineWidth = c.width
        g.beginPath()
        g.moveTo(plot.x, c.at)
        g.lineTo(plot.x + plot.w, c.at)
        g.stroke()
        g.restore()
        g.fillStyle = colour
        g.textAlign = 'left'
        g.fillText(
          `${o.type === 'limit' ? 'LIMIT' : 'STOP'} ${long ? 'BUY' : 'SELL'}`
          + `  ${fmt(at, dp)}  ${fmt(o.qty, 4)}`,
          plot.x + 10, clamp(y - 7, plot.y + 8, plot.y + plot.h - 8),
        )
      }

      // The stub itself, drawn whether or not it is lit: the mark is where
      // the order lives on this chart, and it should not vanish at the moment
      // you point at it.
      g.save()
      g.strokeStyle = colour
      const stub = crisp(g, y, lit ? 2 : 1)
      g.lineWidth = stub.width
      g.globalAlpha = lit ? 1 : 0.72
      g.beginPath()
      g.moveTo(plot.x + plot.w - STUB_W, stub.at)
      g.lineTo(plot.x + plot.w, stub.at)
      g.stroke()
      g.globalAlpha = 1
      // The size, over the stub rather than beside it: the axis is a couple
      // of pixels to the right and a label there would collide with the price
      // tags the position already puts on it.
      g.fillStyle = colour
      g.textAlign = 'right'
      g.fillText(fmt(o.qty, 4), plot.x + plot.w - 3, y - 4)
      g.restore()
    }
    g.restore()
    g.textAlign = 'left'
  }

  // No overlay legend on the price chart.
  //
  // It named every line in the top-left corner, which is a caption over the
  // part of the chart most worth seeing, and the names were answering a
  // question the panel already answers, in a place nobody was asking it. The
  // lines are selectable by pointing at them, which is where a hand already is;
  // the cross that removes one is placed from the line's own last value when
  // there is no name to hang it beside. See crossSpot in Chart.jsx.
  //
  // The list is still cleared, because legendAt reads it and the oscillator
  // panes below still fill it: their labels stay, since a pane of numbers with
  // no name on it is a pane you have to work out.
  legendRef.current = []
}

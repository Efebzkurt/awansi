// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { fmt, formatTime } from '../../../../shared/lib/format.js'
import { barTime } from '../../../market/series.ts'
import { niceTicks, timeStep } from '../geometry.js'
import { TIME_H } from '../layout.js'

export function paintPriceLabels(g, S) {
  const {
    plot,
    range,
    toY,
    axisDp,
  } = S

  // --- price labels ---
  //
  // Labels without a grid behind them. Nothing on this chart needs a ruled
  // background to be read: the candles carry the shape, and the lines that are
  // drawn, VWAP, its bands, a position's levels, all mean something. A grid
  // is the only thing on screen that does not, and it competes with the ones that
  // do at exactly the weight they are drawn at.
  const ticks = niceTicks(range.lo, range.hi, Math.max(2, Math.floor(plot.h / 52)))
  for (const p of ticks) {
    const y = Math.round(toY(p)) + 0.5
    if (y < plot.y || y > plot.y + plot.h) continue
    g.fillStyle = T.dim
    g.textAlign = 'left'
    g.fillText(fmt(p, axisDp), plot.x + plot.w + 8, y)
  }
}

export function paintTimeLabels(g, S) {
  const {
    bars,
    view,
    size,
    plot,
    bw,
    firstVisible,
    lastVisible,
    toX,
  } = S

  // --- time labels ---
  //
  // On a ground of their own, across the whole strip. They used to be painted
  // first with none, and volume, VWAP, drawings and the oscillator pane, all
  // painted after, ran through the strip behind the dates.
  g.fillStyle = T.bg
  g.fillRect(0, size.h - TIME_H, size.w, TIME_H)

  // Nothing at all on an empty series. A range chart opens with no bars and
  // no times to put under them, and a label drawn from a zeroed array reads
  // as 1970, an axis confidently dating a chart that has no candles on it
  // yet.
  if (bars.n > 0) {
    const step = timeStep(view.count, bars.step, plot.w)
    g.textAlign = 'center'
    for (let i = Math.ceil(firstVisible / step) * step; i <= lastVisible; i += step) {
      const x = Math.round(toX(i) + bw / 2) + 0.5
      if (x < plot.x || x > plot.x + plot.w) continue
      // Past the newest bar there is no time to name. On a timed chart the
      // grid runs on into the empty space to the right and the label is a
      // real future minute; a range chart's next bar happens when the market
      // decides, so labelling it would be inventing one.
      if (bars.times && i >= bars.n) continue
      g.fillStyle = T.dim
      g.fillText(formatTime(barTime(bars, i), bars.step ? bars.step < 86400000 : true),
                 x, size.h - TIME_H / 2)
    }
  }
}

// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { clamp, compactNum } from '../geometry.js'

export function paintVolume(g, S) {
  const {
    bars,
    plot,
    bw,
    firstVisible,
    lastVisible,
    toX,
    ind,
    pickedInd,
  } = S

  // --- volume ---
  //
  // Over the candles' own plot rather than in a pane below it, so switching it
  // on does not take a fifth of the chart away from the thing being watched.
  // Under everything else for the same reason a watermark is: it is context for
  // the bars, and a bar you cannot see through is a bar drawn twice.
  //
  // A quarter of the height, scaled to the loudest bar in view rather than in
  // the series. The scale is the point of the shape, what says a bar is busy
  // is the ones beside it, and a day's record from three weeks ago would
  // flatten everything on screen against it.
  if (ind.vol) {
    let peak = 0
    for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
      const v = ind.vol.hist[i]
      if (isFinite(v) && v > peak) peak = v
    }
    if (peak > 0) {
      const band = plot.h * 0.22
      const floor = plot.y + plot.h
      const w = Math.max(1, bw * 0.7)
      g.save()
      // Faint, and the candle's own two colours: the direction is already
      // decided by the bar above it, and a third colour here would be a second
      // opinion about the same bar.
      // Brighter and broader while it is the thing selected, which is the same
      // answer the histogram panes give, see `picked` further down. A line
      // thickens when it is clicked and a histogram had nothing to say at all,
      // so clicking the volume looked like clicking nothing.
      const picked = pickedInd === 'vol'
      const barW = picked ? Math.max(1, bw * 0.82) : w
      g.globalAlpha = picked ? 0.75 : 0.35
      for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
        const v = ind.vol.hist[i]
        if (!isFinite(v) || v <= 0) continue
        const h = (v / peak) * band
        g.fillStyle = ind.vol.side[i] ? T.up : T.down
        g.fillRect(toX(i) + (bw - barW) / 2, floor - h, barW, h)
      }
      g.restore()
    }
  }
}

export function paintVolumeReadout(g, S) {
  const {
    bars,
    plot,
    ind,
    cursor,
  } = S

  // --- what the volume reads ---
  //
  // The turnover of the bar under the pointer, at the left edge of the band the
  // bars stand in. Without it the volume is a shape and nothing else: you can
  // see that one bar is twice its neighbour and there is no way to find out what
  // either of them is.
  //
  // Drawn here rather than beside the bars, three hundred lines up, because the
  // candles are painted in between and a reading behind a candle is a reading
  // nobody can read. Everything it needs is a plot measurement, so recomputing
  // is cheaper than carrying the numbers down.
  //
  // The last bar when the pointer is elsewhere. That is the forming one, so the
  // figure moves with the market, which is what every other reading on this
  // chart does, and a panel that empties when the mouse leaves it is a panel
  // that has to be hovered to be worth having.
  if (ind.vol) {
    const i = clamp(
      Math.floor(cursor && cursor.inPlot ? cursor.i : bars.n - 1), 0, bars.n - 1)
    const v = ind.vol.hist[i]
    if (isFinite(v) && v > 0) {
      const bandTop = plot.y + plot.h - plot.h * 0.22
      g.textAlign = 'left'
      g.fillStyle = T.dim
      g.fillText('Vol', plot.x + 8, bandTop + 8)
      // Neutral. The bar underneath is already coloured by side and saying it
      // twice makes the figure look like a reading that means up or down, when
      // what it means is how much traded, a quantity with no direction in it.
      g.fillStyle = T.bright
      g.fillText(compactNum(v), plot.x + 8 + g.measureText('Vol').width + 7, bandTop + 8)
    }
  }
}

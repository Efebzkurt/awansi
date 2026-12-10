// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { isSessionStart, bandStyle, BAND_PICKED } from '../../lib/vwap'
import { crisp } from '../../lib/crisp.js'

export function paintVwap(g, S) {
  const {
    bars,
    bw,
    firstVisible,
    lastVisible,
    toX,
    toY,
    vwap,
    vwapBands,
    vwapColour,
    pickedInd,
    indicators,
  } = S

  // --- session VWAP and its bands ---
  //
  // Under the candles rather than over them: these are levels to read price
  // against, not things to read instead of price.
  if (vwap) {
    // One series at a time, each drawn as its own set of strokes. A session break
    // lifts the pen, because joining yesterday's closing average to today's first
    // print would draw a slope through prices the level never had, and so does a
    // gap in the values, which is what a session too young to have a dispersion
    // yet leaves behind in the bands.
    // Each point on whole device pixels, see lib/crisp.js: a band runs flat
    // for bars at a time, and a flat run at a fraction of a pixel is drawn
    // faint, then heavy once the chart is dragged a little.
    const line = (values, colour, width) => {
      const c = crisp(g, 0, width)
      g.save()
      g.globalAlpha *= c.ink
      g.strokeStyle = colour
      g.lineWidth = c.width
      g.beginPath()
      let pen = false
      for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
        const v = values[i - vwap.from]
        if (!isFinite(v) || isSessionStart(bars, i)) pen = false
        if (!isFinite(v)) continue
        const x = crisp(g, toX(i) + bw / 2, width).at
        const y = crisp(g, toY(v), width).at
        if (pen) g.lineTo(x, y)
        else g.moveTo(x, y)
        pen = true
      }
      g.stroke()
      g.restore()
    }

    g.save()
    // Bands first, so the VWAP itself is the line on top where they converge at a
    // session open. Outward bands are drawn before inner ones for the same reason.
    //
    // Selected, the bands get heavier along with the line, so the whole study
    // answers the press and not only its middle. The weights are BAND_WIDTH and
    // BAND_PICKED in lib/vwap.js.
    const picked = pickedInd === 'vwap'
    if (vwapBands) {
      for (let b = vwap.mults.length - 1; b >= 0; b--) {
        const { on, colour, width } = bandStyle(indicators?.vwap, b, T.band[b % T.band.length])
        if (!on) continue
        const w = width + (picked ? BAND_PICKED : 0)
        line(vwap.upper[b], colour, w)
        line(vwap.lower[b], colour, w)
      }
    }
    line(vwap.vwap, vwapColour || T.vwap, (indicators?.vwap?.width ?? 1.5) + (picked ? 2 : 0))
    g.restore()
  }
}

export function paintIndicatorOverlays(g, S) {
  const {
    bars,
    plot,
    bw,
    firstVisible,
    lastVisible,
    toX,
    toY,
    ind,
    indicators,
    pickedInd,
  } = S

  // --- indicator overlays ---
  //
  // The VWAP's layer, under the candles, for the VWAP's reason: these are things to
  // read price against, not things to read instead of it. A moving average painted
  // over the bodies hides the one bar you are actually looking at.
  //
  // The pen lifts wherever a value is NaN, which is every bar before an indicator's
  // window is full. That gap is the point, see the head of features/chart/lib/indicators.js.
  const overlay = (values, colour, width, dash) => {
    g.save()
    const c = crisp(g, 0, width)
    g.globalAlpha *= c.ink
    g.strokeStyle = colour
    g.lineWidth = c.width
    if (dash) g.setLineDash(dash)
    g.beginPath()
    let pen = false
    for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
      const v = values[i]
      if (!isFinite(v)) { pen = false; continue }
      const x = crisp(g, toX(i) + bw / 2, width).at
      const y = crisp(g, toY(v), width).at
      if (pen) g.lineTo(x, y)
      else g.moveTo(x, y)
      pen = true
    }
    g.stroke()
    g.restore()
  }

  // A selected line is drawn heavier rather than in another colour. The colour is how
  // you know which indicator it is, and swapping it for a highlight would take that
  // away at the moment you are about to delete it. `base` is the thickness for a
  // setting saved before there was one; see `width` in DEFAULT_INDICATORS.
  const weight = (key, base) => (indicators?.[key]?.width ?? base) + (pickedInd === key ? 2 : 0)

  if (ind.bb) {
    const c = indicators.bb.colour || T.dim
    overlay(ind.bb.up, c, weight('bb', 1))
    overlay(ind.bb.lo, c, weight('bb', 1))
    overlay(ind.bb.mid, c, weight('bb', 1), [4, 4])
  }
  if (ind.don) {
    const c = indicators.don.colour || T.dim
    overlay(ind.don.up, c, weight('don', 1))
    overlay(ind.don.lo, c, weight('don', 1))
    overlay(ind.don.mid, c, weight('don', 1), [4, 4])
  }
  if (ind.kc) {
    const c = indicators.kc.colour || T.dim
    overlay(ind.kc.up, c, weight('kc', 1))
    overlay(ind.kc.lo, c, weight('kc', 1))
    overlay(ind.kc.mid, c, weight('kc', 1), [4, 4])
  }
  if (ind.st) {
    // Drawn in the direction's own colour rather than the indicator's: a
    // supertrend that does not say which side it is on is a line with the
    // information taken out. The pen lifts at a flip, so the two states are
    // two runs rather than one line with a vertical jump through price.
    const w = weight('st', 1.8)
    let pen = false
    let dir = 0
    g.save()
    g.beginPath()
    g.rect(plot.x, plot.y, plot.w, plot.h)
    g.clip()
    g.lineWidth = w
    for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
      const v = ind.st.line[i]
      if (!isFinite(v)) { pen = false; continue }
      if (ind.st.dir[i] !== dir) {
        if (pen) g.stroke()
        g.beginPath()
        g.strokeStyle = ind.st.dir[i] === 1 ? T.up : T.down
        dir = ind.st.dir[i]
        pen = false
      }
      const x = toX(i) + bw / 2
      const y = toY(v)
      if (pen) g.lineTo(x, y)
      else g.moveTo(x, y)
      pen = true
    }
    if (pen) g.stroke()
    g.restore()
  }
  if (ind.ichi) paintIchimoku(g, S, weight('ichi', 1))
  for (const ma of ind.mas) overlay(ma.values, ma.colour, weight(ma.key, 1.5))
}

// Ichimoku, which is the one overlay that draws where there are no bars yet.
//
// The leading spans are computed `shift` bars before the bar they are drawn
// at, so the last `shift` of them lie in the empty space right of the live
// candle. That space is there anyway, it is where the next candles appear, and
// the cloud in it is the part of this indicator people read it for. The
// lagging span is the mirror of it and simply stops `shift` bars short.
function paintIchimoku(g, S, width) {
  const { bars, plot, bw, firstVisible, toX, toY, ind, indicators, view } = S
  const k = ind.ichi
  const c = indicators.ichi || {}
  const end = Math.min(bars.n - 1 + k.shift, Math.ceil(view.start + view.count))
  const x = (i) => toX(i) + bw / 2

  g.save()
  g.beginPath()
  g.rect(plot.x, plot.y, plot.w, plot.h)
  g.clip()

  // The cloud first, under its own edges. One quad per bar, coloured by
  // which span is on top where it starts: green while A is above B, red
  // while it is below, which is the reading the colours exist for.
  g.globalAlpha = 0.14
  for (let i = firstVisible; i < end; i++) {
    const a0 = k.spanA[i]
    const b0 = k.spanB[i]
    const a1 = k.spanA[i + 1]
    const b1 = k.spanB[i + 1]
    if (!isFinite(a0) || !isFinite(b0) || !isFinite(a1) || !isFinite(b1)) continue
    g.fillStyle = a0 >= b0 ? T.up : T.down
    g.beginPath()
    g.moveTo(x(i), toY(a0))
    g.lineTo(x(i + 1), toY(a1))
    g.lineTo(x(i + 1), toY(b1))
    g.lineTo(x(i), toY(b0))
    g.closePath()
    g.fill()
  }
  g.globalAlpha = 1

  const line = (values, colour, w, last) => {
    g.strokeStyle = colour
    g.lineWidth = w
    g.beginPath()
    let pen = false
    for (let i = firstVisible; i <= last && i < values.length; i++) {
      const v = values[i]
      if (!isFinite(v)) { pen = false; continue }
      if (pen) g.lineTo(x(i), toY(v))
      else g.moveTo(x(i), toY(v))
      pen = true
    }
    g.stroke()
  }
  const lastBar = Math.min(bars.n - 1, end)
  line(k.spanA, T.up, 0.8, end)
  line(k.spanB, T.down, 0.8, end)
  line(k.lag, c.colourLag || T.dim, width, lastBar)
  line(k.kijun, c.colourBase || T.dim, width, lastBar)
  line(k.tenkan, c.colour || T.dim, width, lastBar)
  g.restore()
}

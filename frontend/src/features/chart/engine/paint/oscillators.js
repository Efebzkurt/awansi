// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { compactNum } from '../geometry.js'
import { LEG_H, SUB_GAP } from '../layout.js'
import { crisp } from '../../lib/crisp.js'

export function paintOscillatorPanes(g, S) {
  const {
    bars,
    size,
    bw,
    firstVisible,
    lastVisible,
    toX,
    ind,
    subRects,
    pickedInd,
    legendRef,
    indicators,
  } = S

  // --- oscillator panes ---
  //
  // Each pane is its own ground, not a window onto the price chart. Everything
  // painted before this, an average, a band, a drawing, the price axis's own
  // labels, runs down the canvas wherever the price scale sends it, and a pane
  // left clear showed an EMA crossing the RSI. Filled across the whole width
  // and from the top of the gap above, so the gap and the pane's own axis are
  // covered too. All of them before any is drawn, or each fill would paint
  // over the frame of the pane above it.
  g.fillStyle = T.bg
  for (const rect of subRects) {
    g.fillRect(0, rect.y - SUB_GAP, size.w, rect.h + SUB_GAP + 1)
  }

  // Then one loop for all of them, driven by the spec each one carries. What
  // differs between a stochastic and a MACD is a scale and two guide levels, and
  // that is data rather than a branch, see where the specs are built above.
  for (const rect of subRects) {
    const spec = ind.oscs.find((o) => o.key === rect.key)
    if (!spec) continue

    // The scale. Fixed where the indicator has a natural range and the whole way it
    // is read is against levels on that range; fitted to what is on screen where it
    // does not. An auto-fitted RSI would put 70 somewhere different every repaint.
    let lo
    let hi
    if (spec.fixed) {
      [lo, hi] = spec.fixed
    } else {
      lo = Infinity
      hi = -Infinity
      for (const arr of spec.lines) {
        for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
          const v = arr[i]
          if (!isFinite(v)) continue
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
      if (spec.hist) {
        for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
          const v = spec.hist[i]
          if (!isFinite(v)) continue
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
      if (!isFinite(lo) || !isFinite(hi)) { lo = -1; hi = 1 }
      // A quantity is measured from nothing, so its pane starts there.
      if (spec.base0) lo = Math.min(0, lo)
      if (spec.zero) {
        // Keep zero on the scale, or a MACD that has been positive all screen would
        // be drawn as if its own floor were the zero line.
        lo = Math.min(lo, 0)
        hi = Math.max(hi, 0)
      }
      const pad = (hi - lo) * 0.12 || 1
      if (!spec.base0) lo -= pad
      hi += pad
    }
    const span = hi - lo || 1
    const sy = (v) => rect.y + rect.h * (1 - (v - lo) / span)

    g.save()
    g.beginPath()
    g.rect(rect.x, rect.y, rect.w, rect.h)
    g.clip()

    // Tinted outside the guides rather than between them, so the shading only shows
    // up when the reading is somewhere worth noticing.
    if (spec.shade) {
      const [top, bot] = spec.shade
      g.globalAlpha = 0.06
      g.fillStyle = T.up
      g.fillRect(rect.x, rect.y, rect.w, Math.max(0, sy(top) - rect.y))
      g.fillStyle = T.down
      g.fillRect(rect.x, sy(bot), rect.w, Math.max(0, rect.y + rect.h - sy(bot)))
      g.globalAlpha = 1
    }

    // Selected, which for a pane of bars has to be visible in the bars: a line
    // thickens when you click it and a histogram had nothing to say at all, so
    // clicking the volume did nothing you could see.
    const picked = pickedInd === rect.key

    if (spec.hist) {
      // Bars from the zero line, coloured by side. The histogram is the part of a
      // MACD people actually read, so it is drawn under the lines rather than over.
      const w = Math.max(1, bw * (picked ? 0.78 : 0.6))
      const zeroY = sy(0)
      g.globalAlpha = picked ? 0.95 : 0.55
      for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
        const v = spec.hist[i]
        if (!isFinite(v)) continue
        const y = sy(v)
        // A histogram is coloured by its own sign; volume has no sign, so it
        // borrows the direction of the candle it belongs to.
        g.fillStyle = spec.histSide ? (spec.histSide[i] ? T.up : T.down) : (v >= 0 ? T.up : T.down)
        g.fillRect(toX(i) + bw / 2 - w / 2, Math.min(y, zeroY), w, Math.abs(y - zeroY))
      }
      g.globalAlpha = 1
    }

    g.strokeStyle = T.line
    g.lineWidth = crisp(g, 0, 1).width
    g.setLineDash([3, 3])
    for (const lvl of spec.guides || []) {
      const y = crisp(g, sy(lvl), 1).at
      g.beginPath()
      g.moveTo(rect.x, y)
      g.lineTo(rect.x + rect.w, y)
      g.stroke()
    }
    if (spec.zero) {
      g.setLineDash([])
      const y = crisp(g, sy(0), 1).at
      g.beginPath()
      g.moveTo(rect.x, y)
      g.lineTo(rect.x + rect.w, y)
      g.stroke()
    }
    g.setLineDash([])

    const lit = picked
    // The indicator's own thickness, the second and later lines a little under
    // it so the first reads as the one the others are measured against.
    const width = indicators?.[rect.key]?.width ?? 1.5
    spec.lines.forEach((arr, li) => {
      g.strokeStyle = (spec.lineColours && spec.lineColours[li]) || spec.colour || T.bright
      g.lineWidth = Math.max(0.5, width + (lit ? 2 : 0) - (li ? 0.5 : 0))
      g.beginPath()
      let pen = false
      for (let i = firstVisible; i <= lastVisible && i < bars.n; i++) {
        const v = arr[i]
        if (!isFinite(v)) { pen = false; continue }
        const x = toX(i) + bw / 2
        const y = sy(v)
        if (pen) g.lineTo(x, y)
        else g.moveTo(x, y)
        pen = true
      }
      g.stroke()
    })
    g.restore()

    // The frame and the axis labels, outside the clip so they sit on the axis.
    g.strokeStyle = T.line
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(rect.x, rect.y + rect.h + 0.5)
    g.lineTo(rect.x + rect.w, rect.y + rect.h + 0.5)
    g.moveTo(rect.x + rect.w + 0.5, rect.y)
    g.lineTo(rect.x + rect.w + 0.5, rect.y + rect.h)
    g.stroke()

    g.fillStyle = T.dim
    g.textAlign = 'left'
    const marks = spec.guides || (spec.fixed ? spec.fixed : [hi, lo])
    for (const lvl of marks) {
      const y = sy(lvl)
      if (y >= rect.y - 1 && y <= rect.y + rect.h + 1) {
        g.fillText((spec.format || compactNum)(lvl), rect.x + rect.w + 6, y)
      }
    }

    // What it reads right now. The last bar is the forming one, so this number moves
    // with it, which is true of every value on this chart and is the legend's job
    // to make plain.
    // A pane whose indicator is bars rather than lines reads off the bars,
    // volume is the one of those, and its reading is the last bar's turnover.
    const readFrom = spec.lines[0] || spec.hist
    const last = readFrom ? readFrom[bars.n - 1] : NaN
    g.fillStyle = T.dim
    g.fillText(spec.label, rect.x + 8, rect.y + 10)
    let lw = g.measureText(spec.label).width
    if (isFinite(last)) {
      g.fillStyle = spec.colour || T.bright
      const reading = (spec.format || compactNum)(last)
      g.fillText(reading, rect.x + 8 + lw + 8, rect.y + 10)
      // The reading counts as part of the name for the purpose of being clicked on.
      // It is the same indicator, and the cross then lands past both rather than
      // between a label and its own number.
      lw += 8 + g.measureText(reading).width
    }
    legendRef.current.push({
      key: rect.key, x: rect.x + 8, y: rect.y + 10 - LEG_H / 2, w: lw, h: LEG_H,
    })
    g.textAlign = 'left'
  }
}

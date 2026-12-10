// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { barIndexAt } from '../../lib/barindex'
import { levelShown } from '../scalePills.js'

export function paintEntryPath(g, S) {
  const { bars, plot, bw, firstVisible, lastVisible, toX, toY, position, hiddenLevels } = S

  // --- entry path ---
  //
  // A dotted line from the candle the position was entered in, at the entry
  // price, to the candle forming now, at its close. The entry line runs the
  // whole width and says at what price; this says when, and how far the
  // market has gone since, which the flat line cannot.
  //
  // Only a filled position whose opening fill is known: an order has not
  // entered anything, and a start older than the history loaded would be a
  // line from nowhere. It belongs to the entry line, so hiding that hides
  // this with it.
  if (!levelShown(hiddenLevels, 'entry')) return
  if (!position || position.pending || !(position.enteredAt > 0) || !bars?.n) return
  if (bars.times ? position.enteredAt < bars.times[0] : position.enteredAt < bars.t0) return
  const last = bars.formingIndex ?? bars.n - 1
  const i0 = Math.min(Math.floor(barIndexAt(bars, position.enteredAt)), last)
  if (i0 < 0 || last < firstVisible || i0 > lastVisible) return
  const now = bars.close[last]
  if (!(now > 0) || !(position.entry > 0)) return

  const x0 = toX(i0) + bw / 2
  const x1 = toX(last) + bw / 2
  const y0 = toY(position.entry)
  const y1 = toY(now)

  g.save()
  g.beginPath()
  g.rect(plot.x, plot.y, plot.w, plot.h)
  g.clip()
  g.strokeStyle = T.entryFilled
  g.lineWidth = 1
  g.setLineDash([2, 3])
  g.beginPath()
  g.moveTo(x0, y0)
  g.lineTo(x1, y1)
  g.stroke()
  // The start, so the candle reads as the one it begins at.
  g.setLineDash([])
  g.fillStyle = T.entryFilled
  g.beginPath()
  g.arc(x0, y0, 2.5, 0, Math.PI * 2)
  g.fill()
  g.restore()
}

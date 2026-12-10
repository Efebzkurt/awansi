// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'

export function paintAxisSeparators(g, S) {
  const {
    size,
    plot,
  } = S

  // --- axis separators ---
  g.strokeStyle = T.line
  g.beginPath()
  g.moveTo(plot.x + plot.w + 0.5, plot.y)
  g.lineTo(plot.x + plot.w + 0.5, plot.y + plot.h)
  g.moveTo(plot.x, plot.y + plot.h + 0.5)
  g.lineTo(size.w, plot.y + plot.h + 0.5)
  g.stroke()
}

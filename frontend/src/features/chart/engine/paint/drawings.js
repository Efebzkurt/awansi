// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { paint as paintDrawing } from '../../lib/drawings'

export function paintDrawings(g, S) {
  const {
    map,
    drawings,
    showDrawings,
    pending,
    pickedId,
  } = S

  // --- drawings ---
  //
  // Above the candles they were drawn against, and below everything the market
  // itself puts on the chart: the live price, the open position, the trades that
  // happened. Your lines are an argument about where price should go, those are
  // where it is, and where the two overlap it is the fact that has to stay legible.
  //
  // The one being dragged out is painted last so it is never hidden under the ones
  // already there, which is the only moment where the argument outranks the facts.
  if (showDrawings) {
    for (const d of drawings) paintDrawing(g, d, map, { selected: d.id === pickedId })
    if (pending) paintDrawing(g, pending, map, { ghost: true })
  }
}

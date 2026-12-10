// The chart, painted.
//
// Nine hundred lines that put pixels on a canvas and decide nothing else. It
// was the body of one useEffect in Chart.jsx, and it is here for the reason the
// effect was hard to read: the file it lived in is about state, what is
// selected, what is being dragged, what the pointer is over, and this is about
// what that state looks like.
//
// **The order of what follows is the behaviour.** This is one canvas painted
// back to front: the price labels, then the overlays, then the candles, then the
// position and the orders on top of them, the oscillators and the dates under
// them, then the crosshair over everything.
// Every section is separated by its own `// --- name ---` banner, and moving one
// past another changes what covers what. Nothing here may be reordered.
//
// Everything it reads arrives in one object rather than through the closure it
// used to have, and each banner section is its own function under paint/,
// called below in the order it always ran. The sections themselves are
// unmodified; each takes the fields it reads from the same object.

import { paintPriceLabels, paintTimeLabels } from './paint/labels.js'
import { paintVolume, paintVolumeReadout } from './paint/volume.js'
import { paintVwap, paintIndicatorOverlays } from './paint/overlays.js'
import { paintSeams, paintCandles } from './paint/candles.js'
import { paintDrawings } from './paint/drawings.js'
import { paintLivePrice } from './paint/livePrice.js'
import { paintClosedTrades } from './paint/trades.js'
import { paintOpenPosition } from './paint/position.js'
import { paintEntryPath } from './paint/entryPath.js'
import { paintRestingOrders } from './paint/resting.js'
import { paintOscillatorPanes } from './paint/oscillators.js'
import { paintCrosshair } from './paint/crosshair.js'
import { paintLevelStrip } from './paint/levelStrip.js'
import { paintAxisSeparators } from './paint/axes.js'

export function paintChart(g, S) {
  // --- price labels ---
  paintPriceLabels(g, S)
  // --- volume ---
  paintVolume(g, S)
  // --- session VWAP and its bands ---
  paintVwap(g, S)
  // --- indicator overlays ---
  paintIndicatorOverlays(g, S)
  // --- seams ---
  paintSeams(g, S)
  // --- candles ---
  paintCandles(g, S)
  // --- drawings ---
  paintDrawings(g, S)
  // --- live price ---
  paintLivePrice(g, S)
  // --- closed trades ---
  paintClosedTrades(g, S)
  // --- entry path, under the position's lines ---
  paintEntryPath(g, S)
  // --- open position ---
  paintOpenPosition(g, S)
  // --- other resting orders ---
  paintRestingOrders(g, S)
  // --- oscillator panes ---
  paintOscillatorPanes(g, S)
  // --- time labels ---
  // Here rather than with the price labels: they fill their strip, and
  // everything above this line can reach it. The crosshair's date tag below
  // still sits over them.
  paintTimeLabels(g, S)
  // --- what the volume reads ---
  paintVolumeReadout(g, S)
  // --- crosshair ---
  paintCrosshair(g, S)
  // --- the levels, in the strip beyond the price axis ---
  paintLevelStrip(g, S)
  // --- axis separators ---
  paintAxisSeparators(g, S)
}

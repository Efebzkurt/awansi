// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { fmt } from '../../../../shared/lib/format.js'
import { inkOn } from '../geometry.js'
import { crisp } from '../../lib/crisp.js'

export function paintLevelStrip(g, S) {
  const {
    plot,
    toY,
    priceW,
    dp,
    levelPills,
    pdHover,
    pdPinned,
    hiddenLevels,
  } = S

  // --- the levels, in the strip beyond the price axis ---
  //
  // Beyond the axis rather than on it, because the axis is where this market's
  // own prices are. A level is a different kind of fact, where a line is now,
  // where yesterday stopped, and eight boxes among the live figures would
  // turn the axis into a list. Named here instead, with the number a hover
  // away.
  //
  // Opening leftwards is what makes that hover cheap. The price appears in the
  // same box the last price is drawn in, at the same left edge, so it can be
  // read against the axis it is covering without the eye moving.
  // A pinned level, drawn across the plot in the colour of the pill it belongs
  // to, so the line and the name that explains it are the same colour.
  //
  // Dotted, and that is the whole point of the dots: every solid horizontal on
  // this chart is a real thing, a VWAP, a stop, an entry the venue is holding,
  // and this is a reading aid somebody switched on. It has to be legible
  // without ever being mistaken for a level the market or an order put there.
  //
  // At the true price rather than at pill.y. A crowded strip nudges pills apart
  // to keep their names readable, so the box is only approximately where its
  // level is; the line is the thing being measured against and cannot be
  // approximate.
  //
  // Clipped to the plot so it stops at the axis, and drawn here, after the
  // candles, before the strip, so it reads over the chart and under the pill
  // that switched it on.
  const pinned = levelPills().filter((pill) => pdPinned?.has(pill.key))
  if (pinned.length) {
    g.save()
    g.beginPath()
    g.rect(plot.x, plot.y, plot.w, plot.h)
    g.clip()
    g.lineWidth = crisp(g, 0, 1).width
    g.setLineDash([2, 4])
    for (const pill of pinned) {
      const y = crisp(g, toY(pill.price), 1).at
      if (!isFinite(y) || y < plot.y || y > plot.y + plot.h) continue
      g.strokeStyle = pill.colour
      g.beginPath()
      g.moveTo(plot.x, y)
      g.lineTo(plot.x + plot.w, y)
      g.stroke()
    }
    g.setLineDash([])
    g.restore()
  }

  for (const pill of levelPills()) {
    // Open while the pointer is on it, and open for as long as it is pinned:
    // a line drawn across the chart with no number beside it is a line whose
    // level has to be measured off the axis by eye.
    const open = pdHover === pill.key || pdPinned?.has(pill.key)
    // Two things reach leftwards out of this box and they are not the same
    // reach: the price a hover uncovers takes the whole axis, and a caret takes
    // the few pixels it is drawn in. A pill doing both is opened, and the caret
    // travels with the left edge.
    const lead = pill.lead || 0
    const x = open ? pill.x - priceW : pill.x - lead
    const w = open ? pill.w + priceW : pill.w + lead
    // A position's level pressed off on this chart keeps its pill, or there
    // would be nothing to press to bring it back, but as an outline: the name
    // is still here and the line it names is not. See POSITION_PILLS.
    const gone = hiddenLevels?.has(pill.key)
    if (gone) {
      g.strokeStyle = pill.colour
      g.lineWidth = 1
      g.strokeRect(x + 0.5, pill.y - 8.5, w - 1, 17)
      g.fillStyle = pill.colour
    } else {
      g.fillStyle = pill.colour
      g.fillRect(x, pill.y - 9, w, 18)
      g.fillStyle = inkOn(pill.colour)
    }
    if (open) {
      g.textAlign = 'left'
      g.fillText(fmt(pill.price, dp), x + 7, pill.y)
    }
    // The name keeps its place whether the box is open or shut, so opening one
    // reads as the price arriving rather than as the label moving. A caret in
    // front of it means the level is past the edge this pill is resting on.
    g.textAlign = 'right'
    g.fillText(pill.label, pill.x + pill.w - 5, pill.y)
    // On the left edge, on its own, rather than on the front of the name. Kept
    // out of the same string because the name is right-aligned and a mark glued
    // to it pushes the whole label left by however wide the glyph is, which
    // is the label moving to say something that is not about the label.
    if (pill.off) {
      g.textAlign = 'left'
      g.fillText(pill.off === 'up' ? '▴' : '▾', x + 2, pill.y)
    }
    g.textAlign = 'left'
  }
}

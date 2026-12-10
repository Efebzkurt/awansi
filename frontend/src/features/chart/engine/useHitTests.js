// What is under a point on the chart.
//
// The painter owns where a thing is drawn and these own where it can be hit.
// Each is a useCallback with the dependencies it had inside Chart.jsx, so the
// pointer handlers see the same functions they always did.

import { useCallback } from 'react'
import { levelSpan } from '../../ticket/position'
import { HIT_PX, LEG_IN } from '../lib/drawings'
import { clamp } from './geometry.js'
import { bandStyle } from '../lib/vwap'
import { SUB_GAP, GRAB_PX, STUB_W, splitAt } from './layout.js'
import { levelShown } from './scalePills.js'

export function useHitTests({
  bars, plot, subRects, position, resting, ind, vwap, vwapBands, showVwap,
  firstVisible, lastVisible, legendRef, toY, toIndex, vwapStyle, hiddenLevels,
}) {
  // The position's levels this chart draws, as prices. One pressed off on its
  // pill is not drawn, so it is not here either: a line nobody can see is not
  // a line a press can take hold of. See POSITION_PILLS.
  const shown = useCallback(() => (
    position
      ? ['entry', 'tp', 'sl'].filter((w) => levelShown(hiddenLevels, w)).map((w) => position[w])
      : []
  ), [position, hiddenLevels])

  /**
   * Where the remove cross sits for one indicator.
   *
   * On the thing it removes rather than beside its name in the corner. An
   * overlay's cross goes at the right-hand end of its own line, which is where
   * the line is easiest to tell from the four others crossing it; a pane's goes
   * in the pane's top right, away from the label and the reading on the left.
   *
   * Falls back to the legend row it was clicked from when there is no level to
   * put it on, an indicator whose window is not full yet has a name and no
   * line, and the cross still has to be somewhere.
   */
  const crossSpot = useCallback((key, row) => {
    for (const rect of subRects) {
      if (rect.key === key) return { x: rect.x + rect.w - LEG_IN, y: rect.y + 13 }
    }

    const last = (values, from = 0) => (bars.n ? values?.[bars.n - 1 - from] : NaN)
    let price = NaN
    if (key === 'vwap' && vwap) price = last(vwap.vwap, vwap.from)
    else if (key === 'bb' && ind.bb) price = last(ind.bb.up)
    else if (key === 'don' && ind.don) price = last(ind.don.up)
    else if (key === 'kc' && ind.kc) price = last(ind.kc.up)
    else if (key === 'st' && ind.st) price = last(ind.st.line)
    else if (key === 'ichi' && ind.ichi) price = last(ind.ichi.tenkan)
    else {
      const ma = ind.mas.find((m) => m.key === key)
      if (ma) price = last(ma.values)
    }

    if (isFinite(price)) {
      const y = clamp(toY(price), plot.y + 10, plot.y + plot.h - 10)
      return { x: plot.x + plot.w - LEG_IN, y }
    }
    return row ? { x: row.x + row.w + 2, y: row.y + row.h / 2 } : null
  }, [subRects, bars.n, vwap, ind, toY, plot])

  const zone = useCallback((x, y) => {
    if (x > plot.x + plot.w) return 'price'
    // The border above a pane, which drags its height. See splitAt.
    if (splitAt(x, y, plot, subRects) >= 0) return 'split'
    // The oscillator sits between the price plot and the time axis. Without this it
    // reads as the axis, and a double-click meant for nothing in particular would
    // reset the zoom.
    if (subRects.length && y >= subRects[0].y - SUB_GAP / 2) return 'sub'
    if (y > plot.y + plot.h) return 'time'
    if (position) {
      if (levelShown(hiddenLevels, 'tp') && Math.abs(y - toY(position.tp)) <= GRAB_PX) return 'tp'
      if (levelShown(hiddenLevels, 'sl') && Math.abs(y - toY(position.sl)) <= GRAB_PX) return 'sl'
      // The entry, but only while nothing has traded at it and only while the
      // price is a choice.
      //
      // On a filled position this line is a fact, the price the position was
      // opened at, and moving it would rewrite what happened rather than
      // change what is intended; every R on the screen would silently restate
      // itself around a trade that never occurred. On a resting order or a
      // planned limit it is the opposite: it is the whole decision, and it was
      // the one line here you could not take hold of.
      //
      // A planned market order is neither. It is drawn at the live price so the
      // levels have something to be arranged against, but it will fill at
      // whatever the market is when it goes, so a hand that moved it would be
      // setting a price this terminal has no way to honour.
      if (position.pending && position.kind !== 'market' && levelShown(hiddenLevels, 'entry')
          && Math.abs(y - toY(position.entry)) <= GRAB_PX) return 'entry'
    }
    return 'plot'
  }, [plot, subRects, position, toY, hiddenLevels])

  // Whether (x, y) is on the position, meaning on one of its three lines, within
  // the same forgiving reach the drag handles use.
  //
  // The span between them was the target while it was shaded, because the fill was
  // the thing you could see and aim at. With only lines drawn, a click on a candle
  // halfway between the stop and the target would select something the pointer was
  // nowhere near.
  const overPosition = useCallback((x, y) => {
    if (!position) return false
    if (x < plot.x || x > plot.x + plot.w) return false
    return shown().some((level) => Math.abs(y - toY(level)) <= GRAB_PX)
  }, [position, plot, toY, shown])

  /**
   * Whether a point is on the order, taking the order to be the space it holds
   * rather than the lines that bound it.
   *
   * overPosition above answers a different question, "is the pointer near
   * enough to a level to take hold of it", and that is the right question for
   * a drag, where a few pixels either side of a line is exactly the target. It
   * is the wrong one for a menu. Right-clicking to cancel an order means aiming
   * at a trade, and a trade on this chart is the band its target and its stop
   * bracket: the entry sits inside it, and everything between the two is the
   * thing you are pointing at.
   *
   * Padded by the same GRAB_PX, which is what makes this a superset of
   * overPosition rather than a different shape. On an order with no levels the
   * span collapses to one line and the padding is all there is, so it answers
   * exactly what overPosition would have.
   */
  const inOrderSpan = useCallback((x, y) => {
    if (!position) return false
    if (x < plot.x || x > plot.x + plot.w) return false
    const span = levelSpan(shown(), toY, GRAB_PX)
    return !!span && y >= span.top && y <= span.bottom
  }, [position, plot, toY, shown])

  /**
   * The resting order whose stub is under the pointer, if any.
   *
   * The same band paint.js lights one in: the strip of chart the stubs live in
   * at the right-hand edge, and six pixels either side of the mark. Written
   * twice on purpose, the way indicatorAt and legendAt are, the painter owns
   * where a thing is drawn and this owns where it can be hit, and threading a
   * hitbox out of a canvas paint would couple the two in the direction that
   * makes the paint harder to read.
   *
   * Nearest wins rather than first found. Two orders a few pixels apart both
   * answer the band, and the one you meant is the one you were closest to.
   */
  const restingAt = useCallback((x, y) => {
    if (!resting?.length) return null
    if (x < plot.x + plot.w - STUB_W - 8 || x > plot.x + plot.w) return null
    let best = null
    let bestOff = 7
    for (const o of resting) {
      const at = o.price || o.trigger_price || 0
      if (!(at > 0)) continue
      const off = Math.abs(y - toY(at))
      if (off < bestOff) { best = o; bestOff = off }
    }
    return best
  }, [resting, plot, toY])

  const inPlot = useCallback(
    (x, y) => x >= plot.x && x <= plot.x + plot.w && y >= plot.y && y <= plot.y + plot.h,
    [plot],
  )

  // The indicator under the pointer, if any.
  //
  // Tested at the bar the pointer is over rather than against the whole polyline: the
  // line has one value per bar, so "is the pointer near this line" is one subtraction
  // once you know which bar you are on. Walking segments would cost more and answer the
  // same question.
  // Which legend name is under a point, if any.
  //
  // Padded, because these are 10px labels: a couple of pixels of slack either side is
  // the difference between hitting "ema 21" and hitting nothing at all. Read off the
  // ref rather than recomputed, so it cannot disagree with what is on screen.
  const legendAt = useCallback((x, y) => {
    const PAD = 3
    for (const r of legendRef.current) {
      if (x >= r.x - PAD && x <= r.x + r.w + PAD && y >= r.y - PAD && y <= r.y + r.h + PAD) {
        return r
      }
    }
    return null
  }, [legendRef])

  /**
   * The indicator under the pointer, and which part of it.
   *
   * `part` is 'line' for the indicator's own line and 'bands' for a VWAP band.
   * Either way the cross takes the whole indicator off; the bands alone are
   * switched in the VWAP's gear.
   *
   * Tested in the reverse of the order things are painted, so the line you can
   * see is the one you get: the overlays sit over the VWAP, and the VWAP sits
   * over its own bands.
   */
  const indicatorAt = useCallback((x, y) => {
    // A pane belongs entirely to the indicator drawn in it, so anywhere inside one
    // takes hold of it, there is nothing else in there to click.
    for (const r of subRects) {
      if (y >= r.y && y <= r.y + r.h && x >= r.x && x <= r.x + r.w) {
        return { key: r.key, part: 'line' }
      }
    }
    if (!inPlot(x, y)) return null
    const i = clamp(Math.round(toIndex(x) - 0.5), 0, bars.n - 1)
    const near = (arr) => {
      const v = arr?.[i]
      return isFinite(v) && Math.abs(toY(v) - y) <= HIT_PX
    }
    const line = (key) => ({ key, part: 'line' })

    // Moving averages first: they are painted over the bands, and the line you can see
    // is the one you meant to click.
    for (const ma of ind.mas) if (near(ma.values)) return line(ma.key)
    if (ind.bb && (near(ind.bb.up) || near(ind.bb.lo) || near(ind.bb.mid))) return line('bb')
    // The three channels, which drew themselves and answered to nothing: a click
    // on a Donchian edge selected the chart behind it, so the cross that removes
    // one could not be reached from the line itself.
    if (ind.don && (near(ind.don.up) || near(ind.don.lo) || near(ind.don.mid))) return line('don')
    if (ind.kc && (near(ind.kc.up) || near(ind.kc.lo) || near(ind.kc.mid))) return line('kc')
    if (ind.st && near(ind.st.line)) return line('st')
    if (ind.ichi && (near(ind.ichi.tenkan) || near(ind.ichi.kijun) || near(ind.ichi.lag)
      || near(ind.ichi.spanA) || near(ind.ichi.spanB))) return line('ichi')

    if (vwap && showVwap) {
      const at = (arr) => {
        const v = arr?.[i - vwap.from]
        return isFinite(v) && Math.abs(toY(v) - y) <= HIT_PX
      }
      if (at(vwap.vwap)) return line('vwap')
      // Under the level and tested after it, the way they are drawn. A band is
      // not an indicator of its own, it is a switch on this one, which is
      // why it comes back named as part of the VWAP rather than as itself.
      if (vwapBands) {
        for (let b = 0; b < vwap.mults.length; b++) {
          // A band switched off in the gear is not there to be hit.
          if (!bandStyle(vwapStyle, b).on) continue
          if (at(vwap.upper[b]) || at(vwap.lower[b])) return { key: 'vwap', part: 'bands' }
        }
      }
    }

    // The volume last, because it is the only one of these that is not a line
    // and the only one drawn along the bottom of the plot: anything else the
    // pointer might have meant has already been offered the click.
    //
    // The bar itself rather than the band it stands in. The band is a fifth of
    // the chart, and claiming all of it would take every press in the bottom
    // fifth away from panning and from the drawing tools, for an indicator
    // that is only actually there where a bar is.
    if (ind.vol) {
      let peak = 0
      for (let k = firstVisible; k <= lastVisible && k < bars.n; k++) {
        const v = ind.vol.hist[k]
        if (isFinite(v) && v > peak) peak = v
      }
      const v = ind.vol.hist[i]
      if (peak > 0 && isFinite(v) && v > 0) {
        const floor = plot.y + plot.h
        const h = (v / peak) * (plot.h * 0.22)
        if (y >= floor - h - HIT_PX && y <= floor) return line('vol')
      }
    }
    return null
  }, [ind, vwap, vwapBands, vwapStyle, showVwap, subRects, inPlot, toIndex, toY, bars.n,
      plot, firstVisible, lastVisible])

  return {
    crossSpot, zone, overPosition, inOrderSpan, restingAt, inPlot, legendAt, indicatorAt,
  }
}

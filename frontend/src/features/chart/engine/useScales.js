// Price to pixels and back, and bars to pixels and back.
//
// See the three coordinate rules at the top of Chart.jsx: x is bar index, y is
// price from `priceView` or from the visible slice. Everything that draws or
// hit-tests reads these.

import { useCallback, useMemo } from 'react'

export function useScales({ bars, view, live, priceView, plot, priceDp }) {
  const autoRange = useCallback(() => {
    let lo = Infinity
    let hi = -Infinity
    const from = Math.max(0, Math.floor(view.start))
    const to = Math.min(bars.n, Math.ceil(view.start + view.count))
    for (let i = from; i < to; i++) {
      if (bars.low[i] < lo) lo = bars.low[i]
      if (bars.high[i] > hi) hi = bars.high[i]
    }
    if (!isFinite(lo) || !isFinite(hi)) {
      // Nothing visible to scale to. A range chart opens this way and stays
      // that way for its first few seconds: it has no history to fetch, so
      // until the first bar closes there is genuinely nothing in the series.
      //
      // The last print stands in, because the alternative is a scale of 0 to 1
      // on a market trading at 77,000, an axis reading 0.5 with the price
      // line somewhere far above the top of the pane, and the first thing the
      // user does is scroll looking for their chart. Any pan or zoom while that
      // is on screen captures it as the price view, and then it is still wrong
      // once the bars do arrive.
      //
      // A per-cent either side, which is a window somebody would have chosen.
      const last = live?.snap?.price
      if (last > 0) return { lo: last * 0.99, hi: last * 1.01 }
      return { lo: 0, hi: 1 }
    }
    const pad = (hi - lo) * 0.1 || Math.max(hi * 0.001, 0.5)
    return { lo: lo - pad, hi: hi + pad }
  }, [bars, view, live])

  // The same object for as long as the two numbers are the same, so the paint
  // can list the range as a reason to redraw without redrawing on every render:
  // autoRange builds a new one each time it is called.
  const raw = priceView || autoRange()
  const range = useMemo(() => ({ lo: raw.lo, hi: raw.hi }), [raw.lo, raw.hi])
  const span = range.hi - range.lo || 1

  const toY = useCallback(
    (p) => plot.y + plot.h - ((p - range.lo) / span) * plot.h,
    [plot.y, plot.h, range.lo, span],
  )
  // A pixel, as a price the venue could actually quote.
  //
  // The arithmetic is a pixel divided by a plot height, so it lands on prices
  // with fifteen digits after the point. That was harmless while this only fed
  // the crosshair, which is read through fmt at dp before anybody sees it. It
  // stopped being harmless once the same number became what a dragged level
  // commits: the level dialog opens on the figure it is given, so a stop
  // dropped on BTC read 78771.72555952122, and the browser was holding a price
  // no exchange quotes.
  //
  // Rounded to the instrument's own decimals, which is what dp is for. Done
  // here rather than at the call sites, because all of them want the same thing
  // and the one that gets forgotten is the bug.
  const toPrice = useCallback(
    (y) => {
      const raw = range.lo + ((plot.y + plot.h - y) / plot.h) * span
      return isFinite(raw) ? Number(raw.toFixed(priceDp)) : raw
    },
    [plot.y, plot.h, range.lo, span, priceDp],
  )
  const bw = plot.w / view.count
  const toX = useCallback((i) => plot.x + (i - view.start) * bw, [plot.x, bw, view.start])
  const toIndex = useCallback((x) => view.start + (x - plot.x) / bw, [plot.x, bw, view.start])

  return { range, span, toY, toPrice, bw, toX, toIndex }
}

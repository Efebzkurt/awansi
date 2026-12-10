// The arithmetic of the chart under a closed position: where each candle and
// each fill's tag goes on a box of a given size. Kept apart from the drawing
// so it can be checked without a browser. See PositionChart.jsx.

// A fill is a tag with BUY or SELL in it and a point: GAP pixels clear of the
// candles, TIP pixels of point, then a tag TAG_H tall, so a marker stands
// ARROW pixels off the candles, below them for a buy and above for a sell.
export const GAP = 3
export const TIP = 7
export const TAG_H = 20
export const ARROW = GAP + TIP + TAG_H
const TAG_W = { buy: 40, sell: 46 }

// Room on the right for the price scale, under the plot for the times, and
// above and below the prices for a marker: a sell at the high or a buy at the
// low would otherwise be cut by the edge or sit on the times.
export const AXIS_W = 72
export const AXIS_H = 20
export const TOP = 6 + ARROW

/**
 * Up to `count` round prices between lo and hi, for the scale: steps of 1, 2
 * or 5 times a power of ten, the way a chart's scale reads.
 */
export function priceTicks(lo, hi, count = 5) {
  if (!(hi > lo)) return { ticks: [lo], step: 0 }
  const raw = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)
  const ticks = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(Number(v.toPrecision(12)))
  }
  return { ticks, step }
}

/** Decimal places a tick step needs: none for 50, two for 0.05. */
export function tickPlaces(step) {
  if (!(step > 0) || step >= 1) return 0
  return Math.min(Math.ceil(-Math.log10(step) - 1e-9), 8)
}

/**
 * Where everything goes, on a box `width` by `height`.
 *
 * Each candle has a slot of the plot's width; a fill is drawn at the middle
 * of the candle it happened in, so it sits on the candle rather than between
 * two. The price range takes in every candle and every fill, with a little
 * room above and below.
 */
export function layout(chart, width, height) {
  const step = chart.step_ms || 1
  const from = chart.from_ms
  const count = Math.max(1, Math.round((chart.to_ms - from) / step) + 1)
  const plotW = Math.max(1, width - AXIS_W)
  const plotH = Math.max(1, height - AXIS_H - TOP - ARROW)
  const slot = plotW / count
  const slotOf = (t) => Math.min(count - 1, Math.max(0, Math.floor((t - from) / step)))
  const xOf = (t) => (slotOf(t) + 0.5) * slot

  const prices = []
  for (const b of chart.bars) prices.push(b.h, b.l)
  for (const f of chart.fills) prices.push(Number(f.price))
  const finite = prices.filter((n) => Number.isFinite(n))
  let lo = Math.min(...finite)
  let hi = Math.max(...finite)
  if (!(hi > lo)) { lo -= 1; hi += 1 }
  const room = (hi - lo) * 0.08
  lo -= room
  hi += room
  const yOf = (p) => TOP + ((hi - p) / (hi - lo)) * plotH

  return { count, slot, plotW, plotH, lo, hi, xOf, yOf, slotOf }
}

/**
 * The times along the bottom: about one per `every` pixels, on candle
 * boundaries, written as the day when the candles are days and as the clock
 * (with the day where it changes) when they are not.
 */
export function timeTicks(chart, plotW, every = 120) {
  const step = chart.step_ms
  const count = Math.max(1, Math.round((chart.to_ms - chart.from_ms) / step) + 1)
  const n = Math.max(2, Math.floor(plotW / every))
  const gap = Math.max(1, Math.round(count / n))
  const out = []
  let lastDay = ''
  for (let i = Math.floor(gap / 2); i < count; i += gap) {
    const t = chart.from_ms + i * step
    const d = new Date(t)
    const day = `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })}`
    const two = (x) => String(x).padStart(2, '0')
    const clock = `${two(d.getHours())}:${two(d.getMinutes())}`
    let label
    if (step >= 86400e3) label = day
    else label = day === lastDay ? clock : `${day} ${clock}`
    lastDay = day
    out.push({ i, t, label })
  }
  return out
}

/**
 * Where each fill's tag goes, for a chart laid out as `g`.
 *
 * A tag is wider than a candle, so it is placed clear of every candle it
 * spans, not only its own: a buy under the lowest low among them and a sell
 * over the highest high. On the fill's price it covered the candle it was
 * about, which is the one thing it must not hide. Its point is above the tag
 * for a buy and below it for a sell, in line with the fill's candle; the
 * exact price, size and time are in its tooltip.
 *
 * Tags of the same side that would overlap, two fills a candle apart, are
 * stepped further out one at a time rather than drawn over each other.
 *
 * Each is { fill, buy, word, x, left, w, tipY, top }: x is the fill's candle,
 * tipY where the point ends, and left, top, w the tag's box.
 */
export function placeTags(chart, g) {
  const placed = []
  return chart.fills.map((fill) => {
    const buy = fill.side === 'buy'
    const w = buy ? TAG_W.buy : TAG_W.sell
    const x = g.xOf(fill.at_ms)
    const left = Math.min(Math.max(x - w / 2, 0), Math.max(0, g.plotW - w))
    const half = g.slot / 2
    const under = chart.bars.filter((b) => {
      const bx = g.xOf(b.t)
      return bx + half >= left && bx - half <= left + w
    })
    const price = g.yOf(Number(fill.price))
    const edge = buy
      ? Math.max(price, ...under.map((b) => g.yOf(b.l)))
      : Math.min(price, ...under.map((b) => g.yOf(b.h)))
    let tipY = buy ? edge + GAP : edge - GAP
    let top = buy ? tipY + TIP : tipY - TIP - TAG_H
    const step = (TAG_H + 2) * (buy ? 1 : -1)
    for (let n = 0; n < placed.length; n++) {
      const hit = placed.some((p) => p.buy === buy && p.left < left + w && left < p.left + p.w &&
        p.top < top + TAG_H && top < p.top + TAG_H)
      if (!hit) break
      tipY += step
      top += step
    }
    const tag = { fill, buy, word: buy ? 'BUY' : 'SELL', x, left, w, tipY, top }
    placed.push(tag)
    return tag
  })
}

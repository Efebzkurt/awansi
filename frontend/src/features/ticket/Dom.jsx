import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { T } from '../chart/lib/theme.js'
import { fmt } from '../../shared/lib/format.js'
import { bandOf } from '../market/depth.js'

// The depth of market, a price ladder rather than an order book.
//
// The two show the same data and answer different questions, which is why both are
// here rather than one being the better version of the other.
//
// The book is a list of the levels that exist, best first. It answers "how much is
// there", and it reflows every time a level is added or pulled, because the rows are
// the levels.
//
// The ladder is a fixed grid of prices with the sizes hung off it. Every tick gets a
// row whether anything is resting there or not, so a gap in the book is a visible hole
// rather than two rows that happen to be far apart in price. And the prices hold
// still: size moves through the ladder while the numbers stay where they were, which
// is the only way to watch a level build or get eaten. That is the whole point of a
// DOM, and it is exactly what a book cannot do.
export default function Dom({ bids, asks, quote, rows = 21, step = 0.1, dp = 1, ready = true }) {
  const decimals = dp
  const mid = quote?.bid > 0 && quote?.ask > 0 ? (quote.bid + quote.ask) / 2 : NaN

  // Prices are kept as band counts, not as prices. A ladder is arithmetic on a grid,
  // "the row three steps above this one", and doing that in floating point on 0.001
  // steps puts two rows on the same price and leaves another one empty.
  const tickOf = (p) => bandOf(p, step, false)

  // Where the ladder is anchored.
  //
  // Not the mid, recomputed each frame: that would slide the grid under the pointer at
  // the tick rate and make every row a moving target. It re-centres only when price is
  // most of the way to an edge, so the numbers sit still through everything except an
  // actual move, which is the one time you want to be shown where price went.
  const [centre, setCentre] = useState(null)
  const half = Math.floor(rows / 2)
  const centreRef = useRef(null)
  centreRef.current = centre

  // Which grouping the anchor was set for. A regrouping invalidates it: the anchor
  // counts steps, so after one the same number names a price ten times further from
  // the market.
  const anchorStep = useRef(null)

  useEffect(() => {
    const regrouped = anchorStep.current !== step
    anchorStep.current = step

    // Re-anchoring on a regrouping, rather than clearing and waiting to be
    // re-anchored. Clearing was a separate effect, and it ran after this one and
    // undid it: the ladder emptied on every change of grouping and stayed empty
    // until the mid next moved, which on a quiet symbol is a skeleton sitting
    // there over a market that is trading. Observed on BTCUSDT switching 0.1 to
    // 10, which is not quiet, so `mid` is not as live as it looks either.
    if (!isFinite(mid)) {
      if (regrouped) setCentre(null)
      return
    }
    const t = tickOf(mid)
    const c = centreRef.current
    if (regrouped || c == null || Math.abs(t - c) > half * 0.6) setCentre(t)
  }, [mid, half, step]) // eslint-disable-line react-hooks/exhaustive-deps

  const view = useMemo(() => {
    // No tick yet means no grid: every level would land in one band, and the
    // ladder would draw a column of zeroes and then rearrange itself.
    if (centre == null || !ready) return null

    // Everything resting on each tick, both sides. Levels finer than the tick size get
    // added together rather than one of them winning the row.
    // Bids down, asks up, the same rule the book groups by, so a level sits on the
    // same price in both views.
    const by = new Map()
    const add = (levels, key, up) => {
      for (const l of levels || []) {
        const t = bandOf(l.p, step, up)
        const e = by.get(t) || { b: 0, a: 0 }
        e[key] += l.s
        by.set(t, e)
      }
    }
    add(bids, 'b', false)
    add(asks, 'a', true)

    const out = []
    let max = 0
    for (let i = half; i >= -half; i--) {
      const t = centre + i
      const e = by.get(t) || { b: 0, a: 0 }
      max = Math.max(max, e.b, e.a)
      out.push({ t, price: t * step, bid: e.b, ask: e.a })
    }
    return { list: out, max: max || 1e-9 }
  }, [bids, asks, centre, half, step, ready])

  const bestBid = quote?.bid > 0 ? bandOf(quote.bid, step, false) : null
  const bestAsk = quote?.ask > 0 ? bandOf(quote.ask, step, true) : null

  return (
    <div className="dom">
      <div className="book-head">
        <span className="dim">Bid</span>
        <span className="dim">Price</span>
        <span className="dim">Ask</span>
      </div>

      {view ? (
        <div className="dom-rows">
          {view.list.map((r) => (
            <DomRow
              key={r.t}
              r={r}
              max={view.max}
              decimals={decimals}
              // The touch, on both sides. Everything above the best ask and below the
              // best bid is somebody's resting order; these two are the price.
              touch={r.t === bestBid ? 'bid' : r.t === bestAsk ? 'ask' : null}
              bidColour={T.bid}
              askColour={T.ask}
            />
          ))}
        </div>
      ) : (
        <Waiting />
      )}
    </div>
  )
}

// Sizes span nine orders of magnitude across the symbol list, so the same three
// significant figures and magnitude suffix the book uses. Kept identical on purpose:
// switching between the two views must not change what a number means.
function compact(v) {
  if (!v) return ''
  const abs = Math.abs(v)
  if (abs >= 1e9) return (v / 1e9).toFixed(2) + 'B'
  if (abs >= 1e6) return (v / 1e6).toFixed(2) + 'M'
  if (abs >= 1e3) return (v / 1e3).toFixed(1) + 'k'
  if (abs >= 100) return v.toFixed(0)
  if (abs >= 1) return v.toFixed(2)
  return v.toFixed(3)
}

/**
 * The ladder with nothing in it yet.
 *
 * The same grid as a real row, fourteen deep, so the panel is already the
 * height it will be when the first quote lands and the ticket underneath does
 * not hop. The widths are a fixed pattern rather than random ones: random
 * widths are redrawn on every render, and a book that reshuffles while it is
 * empty looks like data.
 *
 * The sentence this replaced said "waiting for a quote" in the middle of an
 * empty column, which is what a panel that has finished and found nothing looks
 * like. The words are kept for anything reading the page aloud, where an
 * animation says nothing at all.
 */
const SKEL = [38, 62, 25, 71, 44, 55, 33, 68, 29, 58, 47, 36, 64, 41]

function Waiting() {
  return (
    <div className="dom-rows dom-skel" role="status" aria-label="waiting for a quote">
      {SKEL.map((w, i) => (
        <div className="dom-row" key={w + '-' + i}>
          <div className="dom-cell bid"><i className="skel" style={{ width: `${w}%` }} /></div>
          <div className="dom-px"><i className="skel" /></div>
          <div className="dom-cell ask">
            <i className="skel" style={{ width: `${SKEL[SKEL.length - 1 - i]}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * One price on the ladder.
 *
 * Drawn again only when something it shows has changed. A book update moves a
 * handful of levels, and the ladder used to redraw all twenty-seven rows for
 * each one, which was most of what the book cost. What a row shows is its price,
 * the two sizes, how long the bars are against the biggest level on the ladder,
 * whether it is the touch, and the two colours, which are handed in rather than
 * read off the palette here so a change of theme is a change this can see.
 */
export const DomRow = memo(function DomRow({ r, max, decimals, touch, bidColour, askColour }) {
  // Bars grow inward from the outside edges, so the two sides lean toward the price
  // column and the shape of the book reads down the middle of the ladder.
  const bar = (v, colour, side) => (v ? (
    <i
      className={`dom-bar ${side}`}
      style={{ width: `${Math.min(100, (v / max) * 100)}%`, background: colour, opacity: 0.18 }}
    />
  ) : null)

  return (
    <div className={`dom-row ${touch ? `at at-${touch}` : ''}`}>
      <div className="dom-cell bid">
        {bar(r.bid, bidColour, 'l')}
        <span>{compact(r.bid)}</span>
      </div>
      <div className="dom-px">{fmt(r.price, decimals)}</div>
      <div className="dom-cell ask">
        {bar(r.ask, askColour, 'r')}
        <span>{compact(r.ask)}</span>
      </div>
    </div>
  )
}, sameRow)

// Whether a row would draw the same. The row object is built fresh on every
// update, so it is compared by what is in it.
export function sameRow(a, b) {
  return a.r.price === b.r.price && a.r.bid === b.r.bid && a.r.ask === b.r.ask
    && a.max === b.max && a.decimals === b.decimals && a.touch === b.touch
    && a.bidColour === b.bidColour && a.askColour === b.askColour
}

import { memo, useMemo } from 'react'
import { T } from '../chart/lib/theme.js'
import { fmt } from '../../shared/lib/format.js'
import { aggregate } from './depth.js'

// The order book ladder.
//
// Depth is drawn as a bar behind each row, scaled to the largest size on
// screen rather than to a fixed maximum. A fixed scale makes the ladder look
// empty in a quiet market and saturated in a busy one, which is the opposite of
// what it is for: the question is always "how much is here compared to the rest
// of what I can see".
//
// Sizes are cumulative from the touch outward, because that is the number that
// answers what a market order costs. Per-level size is shown too, but the
// depth bar tracks the cumulative figure.
export default function Book({ bids, asks, quote, rows = 14, step = 0.1, dp = 1, ready = true }) {
  const view = useMemo(() => {
    // Cumulative is summed after grouping, not before: it has to be the total resting
    // between the touch and the row you are reading, and a band that swallowed four
    // levels is one row of that sum, not four.
    const takeSide = (levels, up) => {
      const out = []
      let cum = 0
      for (const l of aggregate(levels, step, up).slice(0, rows)) {
        cum += l.s
        out.push({ price: l.p, size: l.s, cum })
      }
      return out
    }
    const b = takeSide(bids, false)
    const a = takeSide(asks, true)

    // Measured before the padding goes in: the deepest row is the last real one, and
    // the pads have no size to be the biggest.
    const max = Math.max(
      b.length ? b[b.length - 1].cum : 0,
      a.length ? a[a.length - 1].cum : 0,
      1e-9,
    )

    // Grouping collapses many levels into few bands, and at the coarse end the feed's
    // depth window may only reach across one or two of them. The rows are padded out
    // so the panel is the same height whatever is in it: a book that got shorter as
    // you grouped it would move the ticket under it and make the rail jump about on a
    // control you are using to look more closely, not less.
    while (b.length < rows) b.push(null)
    while (a.length < rows) a.push(null)

    return { bids: b, asks: a, max }
  }, [bids, asks, rows, step])

  // Nothing has arrived yet. Not the same as a thin book: one level is an
  // answer, and this is the socket still opening. `ready` is the other half of
  // it, levels with no tick to group them by are not a book, they are a
  // guess at one.
  const waiting = !ready || (!bids?.length && !asks?.length)

  const spread = quote && quote.ask > 0 && quote.bid > 0 ? quote.ask - quote.bid : NaN
  const spreadBps = isFinite(spread) && quote.bid > 0 ? (spread / quote.bid) * 10000 : NaN
  const decimals = dp

  return (
    <div className="book">
      <div className="book-head">
        <span className="dim">Price</span>
        <span className="dim">Size / Cum</span>
      </div>

      {waiting ? <Waiting rows={rows} /> : (
        <>
          {/* Asks are drawn best-last so the touch sits next to the spread. */}
          <div className="book-side">
            {view.asks.slice().reverse().map((l, i) => (
              <Row key={l ? `a${l.price}` : `pa${i}`} l={l} max={view.max} colour={T.ask} decimals={decimals} />
            ))}
          </div>

          <div className="book-spread">
            <span className="bs-price">{quote ? fmt(quote.bid, decimals) : '-'}</span>
            <span className="bs-mid">
              {isFinite(spread) ? `${fmt(spread, decimals)}  ${spreadBps.toFixed(1)}bp` : 'no quote'}
            </span>
            <span className="bs-price">{quote ? fmt(quote.ask, decimals) : '-'}</span>
          </div>

          <div className="book-side">
            {view.bids.map((l, i) => (
              <Row key={l ? `b${l.price}` : `pb${i}`} l={l} max={view.max} colour={T.bid} decimals={decimals} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * The book before the first frame.
 *
 * Both sides with the spread strip between them, in the book's own rows, so the
 * panel is already the height it will be and the ticket below it does not hop
 * when the socket opens. The same treatment the ladder gets: the two share a
 * slot, and switching between them must not change what waiting looks like.
 *
 * The widths are a fixed pattern rather than random ones. Random widths are new
 * on every render, and a book reshuffling while it is empty looks like data.
 */
const SKEL = [64, 41, 78, 33, 57, 46, 71, 29, 62, 38, 74, 44, 55, 36]

function Waiting({ rows }) {
  const side = (from) => Array.from({ length: rows }, (_, i) => (
    <div className="book-row" key={i}>
      <i className="skel bk-skel-px" />
      <i className="skel" style={{ width: `${SKEL[(from + i) % SKEL.length]}%` }} />
      <i className="skel" style={{ width: `${SKEL[(from + i + 5) % SKEL.length]}%` }} />
    </div>
  ))

  return (
    <div className="book-skel" role="status" aria-label="waiting for the book">
      <div className="book-side">{side(0)}</div>
      <div className="book-spread"><i className="skel bk-skel-spread" /></div>
      <div className="book-side">{side(7)}</div>
    </div>
  )
}

// Sizes span nine orders of magnitude across the symbol list, 2.696 BTC and
// 708,777 DOGE are both one level, and a fixed format makes one of them
// unreadable. Three significant figures with a magnitude suffix keeps every row
// the same width and never truncates.
function compact(v) {
  if (!isFinite(v)) return '-'
  const abs = Math.abs(v)
  if (abs >= 1e9) return (v / 1e9).toFixed(2) + 'B'
  if (abs >= 1e6) return (v / 1e6).toFixed(2) + 'M'
  if (abs >= 1e3) return (v / 1e3).toFixed(1) + 'k'
  if (abs >= 100) return v.toFixed(0)
  if (abs >= 1) return v.toFixed(2)
  return v.toFixed(3)
}

/**
 * One level of the book.
 *
 * Drawn again only when something it shows has changed, the ladder's rule, see
 * DomRow. A level is a fresh object on every update, so it is compared by what
 * is in it; the colour is handed in rather than read off the palette here, so a
 * change of theme is a change this can see.
 */
const Row = memo(function Row({ l, max, decimals, colour }) {
  // An empty row still has to be a row, or the panel loses its height. The space is
  // load-bearing: an empty div has no line box, so it collapses to its two pixels of
  // padding and the padding stops holding the panel up at all.
  if (!l) return <div className="book-row" aria-hidden="true">&nbsp;</div>
  const pct = Math.min(100, (l.cum / max) * 100)
  return (
    <div className="book-row">
      <div
        className="book-depth"
        style={{ width: `${pct}%`, background: colour, opacity: 0.16 }}
      />
      <span className="bk-price" style={{ color: colour }}>{fmt(l.price, decimals)}</span>
      <span className="bk-size">{compact(l.size)}</span>
      <span className="bk-cum dim">{compact(l.cum)}</span>
    </div>
  )
}, sameLevel)

// Whether a level would draw the same. Exported for the test.
export function sameLevel(a, b) {
  const same = a.l === b.l || (a.l && b.l
    && a.l.price === b.l.price && a.l.size === b.l.size && a.l.cum === b.l.cum)
  return Boolean(same) && a.max === b.max && a.decimals === b.decimals && a.colour === b.colour
}

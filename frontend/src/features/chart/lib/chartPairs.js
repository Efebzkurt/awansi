// Which markets the charts are on, biggest chart first.
//
// A widget added to the desk opens on the pair of the biggest chart, and one
// linked to the charts offers only their pairs: the book or the trades are
// almost always wanted for what is being looked at, and what is looked at is
// what the most screen was given to. It used to open on whatever pair that
// widget last read, which put a gold tape beside a HYPE and a BTC chart.

/**
 * How much screen each charted market has, by symbol, read off the panes as
 * drawn. A market on two panes counts its bigger one. Empty where nothing is
 * drawn yet, a test or the first render, and then the panes' own order stands.
 */
export function measurePanes(root = typeof document === 'undefined' ? null : document) {
  const out = {}
  if (!root?.querySelectorAll) return out
  for (const el of root.querySelectorAll('section.pane[data-symbol]')) {
    const r = el.getBoundingClientRect()
    const area = Math.max(0, r.width) * Math.max(0, r.height)
    const sym = el.getAttribute('data-symbol')
    if (sym && area > (out[sym] || 0)) out[sym] = area
  }
  return out
}

/**
 * The markets the panes are on, once each, the biggest first and otherwise in
 * the panes' own order: the first pane of a layout is its big one.
 */
export function chartPairs(panes, sizes = {}) {
  const order = []
  for (const p of panes || []) {
    if (p?.symbol && !order.includes(p.symbol)) order.push(p.symbol)
  }
  return order
    .map((sym, i) => ({ sym, i, area: sizes[sym] || 0 }))
    .sort((a, b) => b.area - a.area || a.i - b.i)
    .map((x) => x.sym)
}

/**
 * Where each widget keeps whether it is linked to the charts, in the browser
 * and in the desk saved to the account. Linked is the default: the book, the
 * trades and the funding are almost always wanted for a market on the charts.
 *
 * These are the second keys. The first ones read off unless turned on, and
 * every desk wrote that "off" back the moment it loaded, so a desk nobody had
 * unlinked would still read unlinked. Those keys are left behind.
 */
export const LINK_KEYS = {
  book: 'tb.book.link.v2',
  trades: 'tb.trades.link.v2',
  funding: 'tb.funding.link.v2',
}
export const LINK_FIELDS = {
  book: 'bookOnCharts',
  trades: 'tapeOnCharts',
  funding: 'fundingOnCharts',
}

/** On unless turned off. */
export const readLinked = (s) => s !== '0'

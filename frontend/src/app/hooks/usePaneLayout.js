// The charts on screen: how many, which markets, and on what timeframe.
//
// Choosing a layout, changing a pane, closing one, and the arithmetic that
// carries a range span from one market to another. Called after useSeries in
// App, because sizing a span needs the prices and the tick sizes it brings.

import { LAYOUTS, layoutById } from '../../features/chart/LayoutPicker.jsx'
import {
  isRangeTf, priceFrom, rangeSpanFor, spanCarriedTo as carrySpan,
} from '../../features/chart/lib/rangespan.js'
import { mkey } from '../../features/market/keys.js'

export const DEFAULT_SYMBOLS = ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'XRPUSDC']

// The clock timeframe a pane opens on when nothing says otherwise.
export const DEFAULT_TF = '5m'

let nextPaneId = 1
export const makePane = (symbol, tf = DEFAULT_TF) => ({ id: `p${nextPaneId++}`, symbol, tf })

// `market` is the market store, read when a span is carried rather than handed
// in as values: the prices move on every frame, and this needs them only at the
// moment a pane changes. See features/market/store.js.
export function usePaneLayout({
  panes, setPanes, setLayoutId, setActiveId, shelvedPanes,
  instBySym, market, account, onClosed, onSwapped,
}) {
  // Match the pane count to the chosen layout.
  //
  // The second chart is the first one's market, cut the other way: a clock
  // chart beside a range chart, or a range chart beside a clock one. That is
  // the split worth opening by default, the two shapes answer different
  // questions about the same market, and putting a second symbol there instead
  // makes splitting a decision about what to watch rather than how to read what
  // you are already watching.
  //
  // The panes past the second fill with markets not already on screen, on the
  // first pane's timeframe, which is what every new pane used to do.
  const setLayout = (id) => {
    const l = layoutById(id)
    setLayoutId(id)

    // Read out of state rather than through an updater, because the shelf below
    // is taken from as well as added to, and an updater React may run twice
    // would take from it twice.
    const prev = panes
    if (prev.length === l.panes) return

    if (prev.length > l.panes) {
      // Shelved, not discarded. Newest first, so the next chart back is the
      // last one taken away.
      shelvedPanes.current = [...prev.slice(l.panes), ...shelvedPanes.current]
      setPanes(prev.slice(0, l.panes))
      return
    }

    const first = prev[0]
    const used = new Set(prev.map((p) => p.symbol))
    const next = [...prev]
    for (let i = prev.length; i < l.panes; i++) {
      // What this layout took away, if it took anything. A window of three
      // BTCUSDT charts cut to two and back to three is three BTCUSDT charts:
      // the layout is a way of looking at what is open, not a decision about
      // what is open.
      const back = shelvedPanes.current.shift()
      if (back) {
        used.add(back.symbol)
        next.push(back)
        continue
      }
      if (i === 1 && first) {
        next.push(makePane(first.symbol, pairedTf(first)))
        continue
      }
      const free = DEFAULT_SYMBOLS.find((s) => !used.has(s)) || DEFAULT_SYMBOLS[0]
      used.add(free)
      // The timeframe carries across markets; a range span does not, so it is
      // re-expressed for the market it is landing on. See spanCarriedTo.
      next.push(makePane(free, isRangeTf(first?.tf) ? spanCarriedTo(first, free) : first?.tf))
    }
    setPanes(next)
  }

  // The other way of cutting the same market: a clock chart becomes a range
  // chart, a range chart becomes a clock one.
  const pairedTf = (pane) => (isRangeTf(pane.tf) ? DEFAULT_TF : rangeTfFor(pane.symbol))

  // A range span sized for one market, in that market's own ticks.
  //
  // A span cannot be carried between symbols as the number it is written as.
  // "1000r" is a thousand of *that instrument's* ticks: a hundred dollars on
  // BTCUSDT, ten dollars on ETHUSDT, and ten dollars on SOLUSDT as well, which
  // is a tenth of its price, a bar every few days, and a chart nobody asked for.
  // Carrying the figure was what a new pane used to do, and it is why a
  // four-pane layout opened with SOL on a bar it would take a week to close.
  //
  // Falls back to the clock when the instrument is not known yet. A pane opened
  // in the first second after a cold load has no tick size and no price to size
  // a span from, and a bar of the wrong height that the user has to notice and
  // fix is worse than a timeframe they can see is a timeframe.
  const marketOf = (symbol) => ({
    price: priceOf(symbol),
    tick: instBySym[symbol]?.tick_size ?? 0,
  })
  const rangeTfFor = (symbol) => rangeSpanFor(marketOf(symbol), DEFAULT_TF)

  // What a market is trading at.
  //
  // The top of its book if it is charted, and the board's last price if it is
  // not. The second source is what makes a span survive a change of symbol: the
  // market being moved to has no book open yet, the subscription follows the
  // change rather than preceding it, but the watchlist has been carrying its
  // price all along.
  //
  // Zero when neither has arrived, which every caller here reads as "cannot
  // size this" and answers with a timeframe instead of a guess.
  const priceOf = (symbol) =>
    priceFrom(market.get('quotes')[mkey(account.venue, symbol)], market.get('tickers')?.[symbol])


  // A pane, changed.
  //
  // Moving a range chart to another market re-sizes its span, because the span
  // is written in that market's ticks and means nothing in another's. Only when
  // the caller has not asked for a timeframe of its own: a change that names
  // both is a change that already knows what it wants.
  const updatePane = (id, patch) =>
    setPanes((prev) => prev.map((p) => {
      if (p.id !== id) return p
      const next = { ...p, ...patch }
      if (patch.symbol && patch.symbol !== p.symbol && !patch.tf && isRangeTf(p.tf)) {
        next.tf = spanCarriedTo(p, patch.symbol)
      }
      return next
    }))

  // The same bar, on another market.
  //
  // A range span is a distance, and a distance means different things on
  // different instruments: a dollar is a rounding error on BTCUSDT and most of a
  // percent on XRPUSDT, so carrying the figure across gives one chart a bar
  // every few seconds and the other a bar every few days. What is worth keeping
  // is not the distance but what the user chose it as, a fraction of price,
  // which is the thing that makes two range charts comparable at all.
  //
  // So the span is read back as a fraction of the market it was set on and
  // re-expressed in the ticks of the market it is going to. A span of 0.05% of
  // BTCUSDT arrives as 0.05% of XRPUSDT, and both charts close a bar about as
  // often as each other.
  //
  // When the old market cannot be measured, a pane whose price has not
  // arrived, the new market's own default span stands in, and if that cannot
  // be sized either the pane falls back to the clock. See rangeTfFor.
  const spanCarriedTo = (pane, symbol) =>
    carrySpan(pane.tf, marketOf(pane.symbol), marketOf(symbol), DEFAULT_TF)

  // Close one chart and let the rest take the space.
  //
  // The layout follows the count rather than the other way round: with one gone, the
  // arrangement that fits what is left is chosen and the survivors fall into it in the
  // order they were already in. Keeping the old layout would leave a hole where the
  // closed chart was, which is not a layout anyone picked.
  //
  // Which arrangement, when several hold the same number: the first one declared for
  // that count, so closing one of four always gives the same three-up rather than
  // something that depends on which one you closed.
  //
  // What is set on each chart, its colours, its indicators and the drawings
  // kept to it, is stored by its place in the row, so `onClosed` is told the
  // place that emptied and moves everything after it up one with its chart.
  // Without that the settings stayed put and the charts slid under them: close
  // the left of three and the range chart came out in the left chart's colours.
  //
  // Read out of state rather than through an updater, for the reason setLayout
  // gives: moving the settings is done once, and an updater may run twice.
  const closePane = (id) => {
    const at = panes.findIndex((p) => p.id === id)
    if (at < 0 || panes.length <= 1) return       // the last chart is not closable
    const next = panes.filter((p) => p.id !== id)
    setPanes(next)
    const fit = LAYOUTS.find((l) => l.panes === next.length)
    if (fit) setLayoutId(fit.id)
    // The ticket follows the chart it was pointed at, if that one is gone.
    setActiveId((cur) => (cur === id ? next[0].id : cur))
    onClosed?.(at)
  }

  // Two charts trade places, carried by a chart's own bar onto another's. The
  // layout and the split stay; the charts move, and what is set on each, kept
  // by its place in the row like a close moves it, goes with it through
  // `onSwapped`. The ticket stays on the chart it was pointed at, wherever
  // that is now, since it follows the chart's id rather than its place.
  //
  // Read out of state rather than through an updater, for the reason
  // closePane gives.
  const swapPanes = (idA, idB) => {
    const a = panes.findIndex((p) => p.id === idA)
    const b = panes.findIndex((p) => p.id === idB)
    if (a < 0 || b < 0 || a === b) return
    const next = panes.slice()
    next[a] = panes[b]
    next[b] = panes[a]
    setPanes(next)
    onSwapped?.(a, b)
  }

  return { setLayout, updatePane, closePane, swapPanes }
}

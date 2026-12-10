// The desk's widgets, each fed from the market store.
//
// Every widget here is the plain one, drawn with the props it has always
// taken. What these add is where the market half of those props comes from:
// the store, subscribed to by the widget that draws it, rather than App's own
// state handed down. A book frame re-renders the book and nothing else; a
// print re-renders the tape. App re-renders when somebody does something.
// See store.js for why.
//
// Each subscribes to as little as it draws. The book reads its one market's
// depth and quote; the ticket reads the charted market's price; the grid reads
// every slice its panes draw from, because a pane draws all of them.

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import ChartGrid from '../chart/ChartGrid.jsx'
import Ticket from '../ticket/Ticket.jsx'
import Blotter from '../account/Blotter.jsx'
import Watchlist from '../watchlist/Watchlist.jsx'
import OrderBook, { DepthView } from './OrderBook.jsx'
import TradesTape from './TradesTape.jsx'
import FundingStats from './FundingStats.jsx'
import { ticketLiquidation } from '../ticket/liquidation.js'
import { mkey } from './keys.js'
import { priceOf } from './active.js'
import { useMarketStore, useSlice, useSliceValue } from './store.js'

/**
 * The charted market's price, re-rendering only when the number changes. See
 * priceOf for which number it is.
 */
export function useActivePrice(venue, symbol, paneId) {
  const store = useMarketStore()
  const subscribe = useCallback((fn) => {
    const offSeries = store.subscribe('series', fn)
    const offQuotes = store.subscribe('quotes', fn)
    return () => { offSeries(); offQuotes() }
  }, [store])
  return useSyncExternalStore(subscribe, () => priceOf(
    paneId ? store.get('series')[paneId] : undefined,
    store.get('quotes')[mkey(venue, symbol)],
    symbol,
  ))
}

/** The price, for a part of a screen that wants only that. */
export function ActivePrice({ venue, symbol, paneId, children }) {
  return children(useActivePrice(venue, symbol, paneId))
}

/** The charts, with every pane's candles, quote, funding, status and day's move. */
export function LiveChartGrid(props) {
  const seriesByPane = useSlice('series')
  const quotesBySym = useSlice('quotes')
  const fundingBySym = useSlice('funding')
  const statusBySym = useSlice('status')
  const tickersBySym = useSlice('tickers')
  const activePrice = useActivePrice(props.account.venue, props.activeSymbol, props.active?.id)
  return (
    <ChartGrid
      {...props}
      seriesByPane={seriesByPane}
      quotesBySym={quotesBySym}
      fundingBySym={fundingBySym}
      statusBySym={statusBySym}
      tickersBySym={tickersBySym}
      activePrice={activePrice}
    />
  )
}

/**
 * The ticket, at the charted market's live price, with where its size would
 * be liquidated worked out at that price. The funding slice is read because
 * the estimate marks every open position at its venue's mark.
 */
export function LiveTicket(props) {
  const { account, activeSymbol, activePaneId, sizeUsd, leverage, instBySym, liqEstimate } = props
  const price = useActivePrice(account.venue, activeSymbol, activePaneId)
  const quote = useSliceValue('quotes', mkey(account.venue, activeSymbol))
  const fundingBySym = useSlice('funding')
  const ticketLiq = useMemo(
    () => ticketLiquidation({
      sizeUsd, price, quote, inst: instBySym[activeSymbol],
      venue: account.venue, symbol: activeSymbol, leverage, liqEstimate,
    }),
    // fundingBySym is not read here: liqEstimate reads the marks from the
    // store when it is called, and a new mark is a new answer, so it is what
    // tells this to ask again. The rule cannot see that through the call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sizeUsd, price, quote, instBySym, activeSymbol, leverage, account.venue, liqEstimate, fundingBySym],
  )
  return <Ticket {...props} activePrice={price} activeQuote={quote} ticketLiq={ticketLiq} />
}

// One market's depth and quote, in the shape DepthView reads: keyed the way
// the store keys them, holding only the market it draws.
function useDepth(venue, symbol) {
  const key = mkey(venue, symbol)
  const book = useSliceValue('books', key)
  const quote = useSliceValue('quotes', key)
  const booksBySym = useMemo(() => ({ [key]: book }), [key, book])
  const quotesBySym = useMemo(() => ({ [key]: quote }), [key, quote])
  return { booksBySym, quotesBySym }
}

/** The book as a widget of the desk. */
export function LiveOrderBook(props) {
  const depth = useDepth(props.account.venue, props.depthSymbol)
  return <OrderBook {...props} {...depth} />
}

/** The rows alone, for the phone, which lays the book out beside its ticket. */
export function LiveDepthView(props) {
  const depth = useDepth(props.account.venue, props.depthSymbol)
  return <DepthView {...props} {...depth} />
}

/** The watchlist, at the board's prices. */
export function LiveWatchlist(props) {
  const tickers = useSlice('tickers')
  return <Watchlist {...props} tickers={tickers} />
}

/** The trades widget's prints. */
export function LiveTradesTape(props) {
  const tape = useSlice('tape')
  return <TradesTape {...props} tape={tape} />
}

/** The funding widget's market's record. */
export function LiveFundingStats(props) {
  const funding = useSliceValue('funding', mkey(props.venue, props.symbol))
  return <FundingStats {...props} funding={funding} />
}

/**
 * The blotter, with each position's funding and mark. Every market's, because
 * the panel lists positions on every market and prices each at its own mark.
 */
export function LiveBlotter(props) {
  const fundingBySym = useSlice('funding')
  const fundingFor = useCallback((v, sym) => fundingBySym[mkey(v, sym)], [fundingBySym])
  return <Blotter {...props} fundingFor={fundingFor} />
}

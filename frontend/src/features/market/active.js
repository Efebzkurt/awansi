// The charted market's live figures, read off the market store.
//
// The ticket aims at the active pane's market, and three things about it move
// on every frame: its price, its best bid and ask, and its candles. They used
// to be worked out in App on every render, which was every frame. Now a widget
// that draws one of them subscribes to it, see live.jsx, and a click that needs
// one reads it at the moment of the click through activeMarket.

import { lastClose } from './series.ts'
import { mkey } from './keys.js'

/**
 * The price every entry is aimed at: the last one that traded, which is the
 * close of the candle on screen and the number on the price axis.
 *
 * This was the book's mid, and the axis has stopped being the mid, see the
 * note in ChartPane. Leaving it there would have split the market strip in
 * two: its buttons fire at the price printed on the strip, while W and S fall
 * through to this, so the same gesture would have filled at two different
 * prices depending on whether it came from the hand on the mouse or the hand
 * on the keyboard. Marker and fill have to be the same number or the marker is
 * decoration.
 *
 * Still not the price a market order really gets, that is the ask for a buy
 * and the bid for a sell, and crossing the spread is a cost this does not
 * charge. But a price that has traded is a defensible thing to rehearse
 * against, and one halfway across a spread is not. The mid stands in only
 * until a candle has arrived.
 *
 * Only the candles of the market asked about. A pane moved to another market
 * keeps the last one's series until its own history lands, and its close read
 * as the new market's price put ETH's 1634.7 in a SOL ticket's limit box: a
 * buy that would have filled at once at the market. The mid stands in then
 * too, and nothing at all is better than another market's number.
 */
export function priceOf(series, quote, symbol) {
  const ours = series && !(symbol && series.symbol && series.symbol !== symbol)
  const traded = ours ? lastClose(series) : NaN
  if (isFinite(traded)) return traded
  return quote?.bid && quote?.ask ? (quote.bid + quote.ask) / 2 : NaN
}

/**
 * The active market as it is right now: its price, its quote, its candles,
 * and every market's funding record, whose marks price open positions.
 */
export function activeMarket(store, venue, symbol, paneId) {
  const quote = store.get('quotes')[mkey(venue, symbol)]
  const series = paneId ? store.get('series')[paneId] : undefined
  return { price: priceOf(series, quote, symbol), quote, series, fundingBySym: store.get('funding') }
}

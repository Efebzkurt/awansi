// Indicators computed from the series the chart already holds.
//
// Everything here is arithmetic on numbers the exchange sent us. That is the whole
// selection rule: an indicator earns its place on this chart by being exactly
// computable, over every bar the chart holds, from open, high, low, close and
// volume. Anything needing the aggressor side of a trade, the open interest, or the
// shape of the book an hour ago is not here, because the honest version of it cannot
// be built from what we hold, and an indicator that is right most of the time is
// worse than no indicator, since it is trusted all of it. Volume delta and CVD were
// removed on 2026-12-05 for that reason: Hyperliquid names the aggressor on a live
// trade but not in its candles, so they were blank across all history.
//
// One family is held to a stated definition rather than to the exchange's own
// figure: VWAP and anchored VWAP. They divide turnover by volume, and Hyperliquid's
// candles carry no turnover, so a bar from its history is weighted at its typical
// price, volume x (high + low + close) / 3, the definition charting platforms use
// when they have nothing better. A bar the daemon folded from live trades carries
// the exact sum of price x quantity. So the line is the usual VWAP, exact only where
// the bars came from the tape, and is never presented as the average price actually
// paid to the cent.
//
// Three disciplines, all of them the ones `atr.js` already sets:
//
//   * **An unwarmed indicator is NaN, never a number.** A recursive average that has
//     not seen its seed window is not a rough version of the indicator, it is a
//     different one. The chart draws gaps, not guesses.
//   * **Seeds are stated, not assumed.** An EMA seeded with the first close and an EMA
//     seeded with an SMA of the first `period` disagree for hundreds of bars. Which one
//     this is, is written down at each function.
//   * **One implementation.** Where TradingView has a settled convention, Wilder
//     smoothing for RSI, a population standard deviation for Bollinger, it is
//     followed, so a level read here is the level other people are looking at.
//
// The bar still forming is included, and its value moves until the bar closes. That is
// true of every live chart and is not a defect; what would be a defect is the reader
// not knowing, which is the legend's job.

// The functions live in ta/, one file per family. This file is the one place
// the rest of the terminal imports them from, so moving one between families
// changes nothing outside ta/.

export {
  sma, ema, MA_KINDS, movingAverage, vwma, wma, rma, hma, dema, tema,
  trueRange, atr, stdev, lsma,
} from './ta/core.js'

export {
  bollinger, anchoredVwap, anchoredVwapBands, donchian, keltner, superTrend, ichimoku, pivots,
} from './ta/overlays.js'

export {
  rsi, macd, stochastic, williamsR, roc, dmi, cci, stochRsi, awesome, trix,
  momentum, vortex, choppiness, aroon, ultimate, cmo,
} from './ta/oscillators.js'

export {
  obv, mfi, cmf, accDist, pvt, easeOfMovement, volumeOsc, forceIndex,
  relativeVolume, settledFunding,
} from './ta/volume.js'

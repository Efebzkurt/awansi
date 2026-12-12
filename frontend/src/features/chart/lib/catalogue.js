// What the dialog offers, and what each one costs to be honest about.
//
// Only indicators that are exactly computable from what the exchange sent us are here,
// and VWAP, which is held to its stated definition instead; see indicators.js.
// No RSI-of-a-guessed-close, no volume delta inferred from where in the bar the close
// landed. The list is short on purpose: see the head of `features/chart/lib/indicators.js`.
import { PIVOT_ANCHORS } from './levels.js'

// `width` is how thick an indicator's line is drawn, on every indicator that draws
// one, at the thickness it was drawn at before it could be set. Volume and the
// Awesome Oscillator are bars, and have none.
export const DEFAULT_INDICATORS = {
  // First on the list because it is the line most traders watch: the session's
  // volume-weighted price, from turnover over volume, see the head of indicators.js
  // for where that turnover is exact and where it is the typical price. Off by default: a new chart opens with the EMA and the previous day's
  // high and low, and VWAP is one switch away in the indicator list.
  //
  // `bandsShown` and `bandColours` are the gear's, one per deviation, in the
  // order of DEFAULT_BANDS in lib/vwap.js. No bands drawn is all three off.
  // `bandWidth` is one thickness for all three; see BAND_WIDTH in lib/vwap.js.
  vwap: {
    on: false, colour: '#2962ff', width: 1.5,
    bandsShown: [true, true, true], bandColours: ['#4caf50', '#808000', '#089981'], bandWidth: 0.6,
  },
  // How every anchored VWAP on the chart is drawn. Not a switch: the drawings are
  // what put one on the chart, see `arms` in the catalogue below. No colour
  // until one is picked, so the line keeps following the Drawings mark it has
  // always been drawn in.
  avwap: {
    width: 1.5, priceTag: true,
    bandsShown: [true, true, true], bandColours: ['#4caf50', '#808000', '#089981'], bandWidth: 0.6,
  },
  ma1: { on: true, kind: 'ema', period: 21, colour: '#f0b90b', width: 1.5 },
  ma2: { on: false, kind: 'ema', period: 50, colour: '#4dd0e1', width: 1.5 },
  ma3: { on: false, kind: 'sma', period: 200, colour: '#ff8a65', width: 1.5 },
  bb: { on: false, period: 20, mult: 2, colour: '#26a69a', width: 1 },
  don: { on: false, period: 20, colour: '#9575cd', width: 1 },
  // The previous session's extremes, from the venue's own daily candle rather
  // than from the bars on screen. On by default: they are read before anything
  // else on a perp, and they cost one request a day.
  //
  // Two colours, because these are two boxes on the price axis with no line and
  // no caption to tell them apart. One colour for both would leave the reader
  // working out which of two numbers is the high, which is the one thing the
  // level is supposed to save them. Neither takes the candle's up or down: those
  // mean direction, and a level has none.
  pdhl: { on: true, colour: '#d19a66', colourLow: '#61afef' },
  // The same pair a week and a month out, from the venue's own weekly candle
  // and from its daily candles folded by calendar month. Off by default:
  // further from price, and read less often than yesterday's.
  pwhl: { on: false, colour: '#e5c07b', colourLow: '#56b6c2' },
  pmhl: { on: false, colour: '#c678dd', colourLow: '#98c379' },
  // The first trade of the venue's day, from its daily candle in progress.
  dopen: { on: false, colour: '#abb2bf' },
  // TradingView's Traditional floor pivots from one finished period. Two
  // colours for the reason the prior-day pair has two: R and S are boxes in
  // a strip, and the colour is what says which side of the pivot a name is.
  piv: { on: false, anchor: 'day', colour: '#ef9a9a', colourLow: '#a5d6a7' },
  // Ichimoku, TradingView's defaults and colours: conversion blue, base red,
  // lagging green. The cloud takes the candles' up and down.
  ichi: {
    on: false, conv: 9, base: 26, span: 52, disp: 26,
    colour: '#2962ff', colourBase: '#b71c1c', colourLag: '#43a047', width: 1,
  },
  kc: { on: false, period: 20, mult: 2, atrPeriod: 10, colour: '#4db6ac', width: 1 },
  st: { on: false, period: 10, mult: 3, colour: '#ffb74d', width: 1.8 },

  // Everything below draws in a pane of its own under the price. The order they stack
  // in lives in Chart.jsx, next to the geometry that depends on it.
  rsi: { on: false, period: 14, colour: '#eaecef', width: 1.5 },
  stoch: { on: false, period: 14, smooth: 3, dPeriod: 3, colour: '#f0b90b', width: 1.5 },
  mfi: { on: false, period: 14, colour: '#7986cb', width: 1.5 },
  willr: { on: false, period: 14, colour: '#ba68c8', width: 1.5 },
  macd: { on: false, fast: 12, slow: 26, signal: 9, colour: '#4dd0e1', width: 1.5 },
  roc: { on: false, period: 9, colour: '#4db6ac', width: 1.5 },
  cmf: { on: false, period: 20, colour: '#a1887f', width: 1.5 },
  obv: { on: false, colour: '#90a4ae', width: 1.5 },
  vol: { on: false, colour: '#787b86' },
  atr: { on: false, period: 14, colour: '#c792ea', width: 1.5 },
  adx: { on: false, period: 14, colour: '#eaecef', width: 1.5 },
  cci: { on: false, period: 20, colour: '#f0b90b', width: 1.5 },
  srsi: { on: false, rsiPeriod: 14, period: 14, smooth: 3, dPeriod: 3, colour: '#4dd0e1', width: 1.5 },
  ao: { on: false, colour: '#90a4ae' },
  trix: { on: false, period: 18, colour: '#ba68c8', width: 1.5 },
  mom: { on: false, period: 10, colour: '#81c784', width: 1.5 },
  sd: { on: false, period: 20, colour: '#a1887f', width: 1.5 },
  vi: { on: false, period: 14, colour: '#61afef', width: 1.5 },
  chop: { on: false, period: 14, colour: '#ffb74d', width: 1.5 },
  ad: { on: false, colour: '#66bb6a', width: 1.5 },
  pvt: { on: false, colour: '#4db6ac', width: 1.5 },
  emv: { on: false, period: 14, colour: '#c792ea', width: 1.5 },
  vosc: { on: false, fast: 5, slow: 10, colour: '#f0b90b', width: 1.5 },
  // Bars in the candles' colours, like volume; the colour is the reading's.
  rvol: { on: false, period: 20, colour: '#787b86' },
  fi: { on: false, period: 13, colour: '#ef5350', width: 1.5 },
  aroon: { on: false, period: 14, colour: '#26a69a', width: 1.5 },
  uo: { on: false, fast: 7, mid: 14, slow: 28, colour: '#f06292', width: 1.5 },
  cmo: { on: false, period: 9, colour: '#4dd0e1', width: 1.5 },
  // The rate the venue charged at each settlement, from its own history.
  fund: { on: false, colour: '#c792ea', width: 1.5 },
}

/**
 * The indicators currently drawn, named the way they are named on the chart.
 *
 * This is what the colour panel lists. Colours live over there rather than here on
 * purpose: "what is on the chart" and "what colour is it" are two different questions,
 * and answering the second one in five places meant five places to look when a line
 * turned out to be the wrong colour.
 *
 * Only the ones that are on. A picker for a line that is not being drawn is a control
 * with no visible effect, which is the kind of thing you end up fiddling with twice
 * before noticing the checkbox.
 *
 * @returns {{key: string, label: string, colour: string}[]}
 */
export function activeIndicators(v) {
  if (!v) return []
  const out = []
  if (v.vwap?.on) out.push({ key: 'vwap', label: 'VWAP', colour: v.vwap.colour })
  for (const k of ['ma1', 'ma2', 'ma3']) {
    if (v[k]?.on) {
      out.push({ key: k, label: `${v[k].kind.toUpperCase()} ${v[k].period}`, colour: v[k].colour })
    }
  }
  if (v.bb?.on) out.push({ key: 'bb', label: `Bollinger ${v.bb.period}`, colour: v.bb.colour })
  if (v.don?.on) out.push({ key: 'don', label: `Donchian ${v.don.period}`, colour: v.don.colour })
  // Two rows for one indicator, each naming the field it writes. See the swatch
  // list in ChartTheme, which is the only thing that reads `field`.
  if (v.pdhl?.on) {
    out.push({ key: 'pdhl', field: 'colour', label: 'Prior Day High', colour: v.pdhl.colour })
    out.push({ key: 'pdhl', field: 'colourLow', label: 'Prior Day Low', colour: v.pdhl.colourLow })
  }
  if (v.pwhl?.on) {
    out.push({ key: 'pwhl', field: 'colour', label: 'Prior Week High', colour: v.pwhl.colour })
    out.push({ key: 'pwhl', field: 'colourLow', label: 'Prior Week Low', colour: v.pwhl.colourLow })
  }
  if (v.pmhl?.on) {
    out.push({ key: 'pmhl', field: 'colour', label: 'Prior Month High', colour: v.pmhl.colour })
    out.push({ key: 'pmhl', field: 'colourLow', label: 'Prior Month Low', colour: v.pmhl.colourLow })
  }
  if (v.dopen?.on) out.push({ key: 'dopen', label: 'Daily Open', colour: v.dopen.colour })
  if (v.piv?.on) {
    out.push({ key: 'piv', field: 'colour', label: 'Pivot and Resistance', colour: v.piv.colour })
    out.push({ key: 'piv', field: 'colourLow', label: 'Pivot Support', colour: v.piv.colourLow })
  }
  if (v.ichi?.on) {
    out.push({ key: 'ichi', field: 'colour', label: 'Ichimoku Conversion', colour: v.ichi.colour })
    out.push({ key: 'ichi', field: 'colourBase', label: 'Ichimoku Base', colour: v.ichi.colourBase })
    out.push({ key: 'ichi', field: 'colourLag', label: 'Ichimoku Lagging', colour: v.ichi.colourLag })
  }
  for (const c of CATALOGUE) {
    // Volume and relative volume are drawn in the candles' own two colours, so that a bar and the
    // candle above it can never disagree about which way it went. There is
    // nothing here for a swatch to set, and a swatch that sets nothing is worse
    // than no swatch: it was grey in this list while the bars on screen were
    // green and red.
    if (c.key === 'vol' || c.key === 'rvol') continue
    if (c.pane && v[c.key]?.on) {
      // The name, then what it is set to: "RSI 14" rather than "14", which is
      // what this row said when the arguments were the whole of it.
      const args = describe(v[c.key])
      out.push({
        key: c.key,
        label: [paneName(c), args].filter(Boolean).join(' '),
        colour: v[c.key].colour,
      })
    }
  }
  return out
}

// The catalogue the search runs over.
//
// `terms` is what you might type looking for the thing, not what it is called. Nobody
// hunting for a 200-period line types "ma3", and somebody who learned the RSI as the
// relative strength index should not have to remember that it gets abbreviated.
export const CATALOGUE = [
  {
    key: 'vwap',
    name: 'VWAP',
    terms: 'vwap volume weighted average price session turnover',
  },
  {
    // Not a setting but a tool: its one argument is a bar, and a bar is
    // something you point at on the chart. No key in the settings; its box
    // is ticked while this chart has one drawn, and ticking it arms the
    // drawing. See `arms` in Indicators.jsx.
    key: 'avwap',
    name: 'Anchored VWAP',
    terms: 'avwap anchored vwap volume weighted average price anchor swing listing event',
    arms: 'avwap',
  },
  {
    // Three slots on one row rather than three rows that read as three
    // indicators. They are one indicator you may have up to three of, a fast,
    // a slow and a long one is the ordinary setup, and listing them
    // separately made a fourteen-row dialog look like a sixteen-row one, with
    // the same name and the same blurb three times over.
    key: 'ma1',
    group: ['ma1', 'ma2', 'ma3'],
    name: 'Moving Average',
    terms: 'ma moving average ema sma wma vwma rma smma hma hull dema tema lsma linreg linear regression least squares exponential simple weighted mean',
  },
  {
    key: 'bb',
    name: 'Bollinger Bands',
    terms: 'bb bollinger bands deviation stdev sigma volatility envelope',
  },
  {
    key: 'don',
    name: 'Donchian Channel',
    terms: 'donchian channel breakout range highest high lowest low turtle',
    nums: [{ field: 'period', min: 2, max: 400 }],
  },
  {
    key: 'pdhl',
    name: 'Prior Day High and Low',
    terms: 'pdh pdl prior previous day high low yesterday level session range',
  },
  {
    key: 'pwhl',
    name: 'Prior Week High and Low',
    terms: 'pwh pwl prior previous week weekly high low level range',
  },
  {
    key: 'pmhl',
    name: 'Prior Month High and Low',
    terms: 'pmh pml prior previous month monthly high low level range',
  },
  {
    key: 'dopen',
    name: 'Daily Open',
    terms: 'daily open do today open session midnight level',
  },
  {
    key: 'piv',
    name: 'Pivot Points',
    terms: 'pivot points standard traditional floor classic support resistance r1 s1 pp',
    choices: [{ field: 'anchor', title: 'Period', options: PIVOT_ANCHORS }],
  },
  {
    key: 'ichi',
    name: 'Ichimoku Cloud',
    terms: 'ichimoku kinko hyo cloud kumo tenkan kijun senkou chikou span',
    nums: [
      { field: 'conv', min: 1, max: 200, title: 'Conversion' },
      { field: 'base', min: 1, max: 200 },
      { field: 'span', min: 1, max: 400, title: 'Leading Span B' },
      { field: 'disp', min: 1, max: 200, title: 'Displacement' },
    ],
  },
  {
    key: 'kc',
    name: 'Keltner Channels',
    terms: 'keltner channel atr envelope volatility band',
    nums: [
      { field: 'period', min: 2, max: 400 },
      { field: 'mult', min: 0.1, max: 10, step: 0.1 },
      { field: 'atrPeriod', min: 2, max: 200, title: 'ATR Period' },
    ],
  },
  {
    key: 'st',
    name: 'Supertrend',
    terms: 'supertrend super trend atr stop trailing flip',
    nums: [
      { field: 'period', min: 2, max: 200, title: 'ATR Period' },
      { field: 'mult', min: 0.1, max: 10, step: 0.1 },
    ],
  },
  {
    key: 'rsi',
    name: 'Relative Strength Index',
    terms: 'rsi relative strength index momentum oscillator wilder overbought oversold',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'stoch',
    name: 'Stochastic',
    terms: 'stochastic stoch %k %d slow oscillator overbought oversold range',
    pane: true,
    nums: [
      { field: 'period', min: 2, max: 200 },
      { field: 'smooth', min: 1, max: 20, title: '%K Smoothing' },
      { field: 'dPeriod', min: 1, max: 20, title: '%D Period' },
    ],
  },
  {
    key: 'mfi',
    name: 'Money Flow Index',
    terms: 'mfi money flow index volume weighted rsi',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'willr',
    name: 'Williams %R',
    terms: 'williams %r percent r range oscillator overbought oversold',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'macd',
    name: 'MACD',
    terms: 'macd moving average convergence divergence histogram signal ema',
    pane: true,
    nums: [
      { field: 'fast', min: 2, max: 200 },
      { field: 'slow', min: 3, max: 400 },
      { field: 'signal', min: 1, max: 200 },
    ],
  },
  {
    key: 'roc',
    name: 'Rate of Change',
    terms: 'roc rate of change momentum percent',
    pane: true,
    nums: [{ field: 'period', min: 1, max: 400 }],
  },
  {
    key: 'cmf',
    name: 'Chaikin Money Flow',
    terms: 'cmf chaikin money flow accumulation distribution volume',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'obv',
    name: 'On-Balance Volume',
    terms: 'obv on balance volume cumulative flow delta accumulation',
    pane: true,
    nums: [],
  },
  {
    key: 'vol',
    name: 'Volume',
    terms: 'volume turnover size traded quantity bars',
    pane: true,
    nums: [],
  },
  {
    key: 'atr',
    name: 'Average True Range',
    terms: 'atr average true range volatility wilder stop distance',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'adx',
    name: 'Directional Movement',
    terms: 'adx dmi directional movement index trend strength wilder di',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'cci',
    name: 'Commodity Channel Index',
    terms: 'cci commodity channel index lambert typical price deviation',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'srsi',
    name: 'Stochastic RSI',
    terms: 'stochastic rsi stochrsi momentum overbought oversold',
    pane: true,
    nums: [
      { field: 'rsiPeriod', min: 2, max: 200, title: 'RSI Period' },
      { field: 'period', min: 2, max: 200 },
      { field: 'smooth', min: 1, max: 20, title: '%K Smoothing' },
      { field: 'dPeriod', min: 1, max: 20, title: '%D Period' },
    ],
  },
  {
    key: 'ao',
    name: 'Awesome Oscillator',
    terms: 'awesome oscillator ao bill williams median price histogram',
    pane: true,
    nums: [],
  },
  {
    key: 'trix',
    name: 'TRIX',
    terms: 'trix triple exponential rate of change momentum',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'mom',
    name: 'Momentum',
    terms: 'momentum mom rate change difference',
    pane: true,
    nums: [{ field: 'period', min: 1, max: 400 }],
  },
  {
    key: 'sd',
    name: 'Standard Deviation',
    terms: 'standard deviation stdev volatility dispersion sigma',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 400 }],
  },
  {
    key: 'vi',
    name: 'Vortex',
    terms: 'vortex vi trend directional movement',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'chop',
    name: 'Choppiness Index',
    terms: 'choppiness chop range sideways trend index',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'ad',
    name: 'Accumulation/Distribution',
    terms: 'accumulation distribution ad volume close location',
    pane: true,
    nums: [],
  },
  {
    key: 'pvt',
    name: 'Price Volume Trend',
    terms: 'price volume trend pvt cumulative',
    pane: true,
    nums: [],
  },
  {
    key: 'emv',
    name: 'Ease of Movement',
    terms: 'ease of movement emv volume range',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 200 }],
  },
  {
    key: 'vosc',
    name: 'Volume Oscillator',
    terms: 'volume oscillator percentage difference averages',
    pane: true,
    nums: [
      { field: 'fast', min: 1, max: 200 },
      { field: 'slow', min: 2, max: 400 },
    ],
  },
  {
    key: 'rvol',
    name: 'Relative Volume',
    terms: 'relative volume rvol unusual spike average volume ratio',
    pane: true,
    nums: [{ field: 'period', min: 2, max: 400 }],
  },
  {
    key: 'fi',
    name: 'Force Index',
    terms: 'force index elder volume move',
    pane: true,
    nums: [{ field: 'period', min: 1, max: 200 }],
  },
  {
    key: 'aroon',
    name: 'Aroon',
    terms: 'aroon up down trend bars since high low chande',
    pane: true,
    nums: [{ field: 'period', min: 1, max: 400 }],
  },
  {
    key: 'uo',
    name: 'Ultimate Oscillator',
    terms: 'ultimate oscillator uo williams buying pressure true range',
    pane: true,
    nums: [
      { field: 'fast', min: 1, max: 200 },
      { field: 'mid', min: 1, max: 200, title: 'Middle' },
      { field: 'slow', min: 1, max: 400 },
    ],
  },
  {
    key: 'fund',
    name: 'Funding Rate',
    terms: 'funding rate settled perpetual perp premium carry fee',
    pane: true,
    nums: [],
  },
  {
    key: 'cmo',
    name: 'Chande Momentum Oscillator',
    terms: 'cmo chande momentum oscillator up down sum',
    pane: true,
    nums: [{ field: 'period', min: 1, max: 400 }],
  },
]

// How closely a row answers the search, lower is closer, or null where some
// word matches nothing. `args` is the row's settings as `describe` reads them.
//
// Every word has to match something, so "ema 50" narrows rather than widens.
// Where it matched decides the order: typing "cha" is looking for Chaikin or
// Chande, not for Aroon, which only matches because Chande invented it. So a
// name that starts with the word comes first, then a word in the name or the
// short name, then the name anywhere, then a word in the terms, then anything
// else. Summed over the words, so "ema 50" still puts the slot that is an EMA 50
// ahead of one that only is an EMA.
export function matchRank(c, words, args = '') {
  const name = c.name.toLowerCase()
  const nameWords = name.split(/[\s/()-]+/)
  const termWords = `${c.terms} ${args}`.toLowerCase().split(/\s+/)
  const hay = `${name} ${c.terms} ${c.key} ${args}`.toLowerCase()
  let rank = 0
  for (const w of words) {
    if (name.startsWith(w)) rank += 0
    else if (nameWords.some((n) => n.startsWith(w)) || c.key.startsWith(w)) rank += 1
    else if (name.includes(w)) rank += 2
    else if (termWords.some((t) => t.startsWith(w))) rank += 3
    else if (hay.includes(w)) rank += 4
    else return null
  }
  return rank
}

// How an indicator reads on the chart. Used for the row's arguments and by the search,
// so typing "ema 50" finds the slot that is currently an EMA 50.
// What a pane's row is called in the colour list.
//
// The abbreviation where it is the name people use, RSI, MACD, OBV, and the
// written-out name where the short form is only readable in a chart legend that
// has no room for anything else. "%R 14" is a label for a corner of a pane; a
// list of colours can afford "Williams %R".
const PANE_SHORT = {
  rsi: 'RSI', stoch: 'Stochastic', mfi: 'MFI', willr: 'Williams %R',
  macd: 'MACD', roc: 'ROC', cmf: 'CMF', obv: 'OBV', vol: 'Volume',
  atr: 'ATR', adx: 'ADX', cci: 'CCI', srsi: 'Stoch RSI', ao: 'AO',
  trix: 'TRIX', mom: 'Momentum', sd: 'StdDev', vi: 'Vortex', chop: 'Chop',
  ad: 'A/D', pvt: 'PVT', emv: 'EMV', vosc: 'Vol Osc', rvol: 'RVOL', fi: 'Force',
  aroon: 'Aroon', uo: 'UO', cmo: 'CMO', fund: 'Funding',
}

function paneName(c) {
  return PANE_SHORT[c.key] || c.name
}

export function describe(v) {

  if (!v) return ''
  if (v.kind) return `${v.kind} ${v.period}`
  if (v.anchor) return v.anchor
  if (v.conv != null) return `${v.conv} ${v.base} ${v.span} ${v.disp}`
  // Whichever of these fields the setting has. The Volume
  // Oscillator has no signal, and printing the field regardless named it
  // "Vol Osc 5 10 undefined" in the colour list.
  if (v.fast != null) return [v.fast, v.mid, v.slow, v.signal].filter((x) => x != null).join(' ')
  if (v.mult != null) return `${v.period} ${v.mult}`
  if (v.smooth != null) return `${v.period} ${v.smooth} ${v.dPeriod}`
  if (v.period != null) return String(v.period)
  return ''
}

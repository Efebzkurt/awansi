// Every indicator on the chart, computed once for the whole series.
//
// Recomputed over the whole series rather than the visible window. Every one of
// these is recursive or windowed, so a value depends on bars to its left whether
// or not they are on screen, computing from the left edge of the viewport would
// give a different, wrong line at every zoom level. A thousand bars through four
// single passes is not worth a cache that could go stale.
//
// This is a pure function of the bars and the settings, which is the whole
// reason it is here rather than in the component: it was the largest useMemo in
// Chart.jsx and nothing about it needs a chart, a canvas or a render.
//
// What comes back is a drawing instruction, not a reading. The overlays, moving
// averages, bands, channels, are values on the price scale. The oscillators are
// a list of pane specs in the order the panes are stacked, each carrying its own
// scale, because these do not share one: a stochastic is read against 80 and 20
// on a fixed 0-to-100 rule and must never be auto-fitted, and a MACD has no
// natural range at all and must always be. Writing that down per indicator is
// what keeps the painting loop from having an opinion about any of them.

import { T, candleUp } from '../lib/theme'
import {
  movingAverage, bollinger, donchian, rsi as rsiOf, macd as macdOf, stochastic,
  keltner as keltnerOf, superTrend as superTrendOf, atr as atrOf, dmi as dmiOf,
  cci as cciOf, stochRsi as stochRsiOf, awesome as awesomeOf, trix as trixOf,
  momentum as momentumOf, stdev as stdevOf, vortex as vortexOf,
  choppiness as choppinessOf, accDist as accDistOf, pvt as pvtOf,
  easeOfMovement as emvOf, volumeOsc as volumeOscOf, forceIndex as forceIndexOf,
  relativeVolume as relativeVolumeOf,
  williamsR, roc as rocOf, obv as obvOf, mfi as mfiOf, cmf as cmfOf,
  aroon as aroonOf, ultimate as ultimateOf, cmo as cmoOf, ichimoku as ichimokuOf,
  settledFunding,
} from '../lib/indicators'
import { barTime } from '../../market/series.ts'

// Which indicators live in a pane of their own rather than on the price, and the order
// they stack in. Bounded ones first, an RSI and a stochastic are read the same way and
// sit better next to each other than either does next to a MACD.
// Everything that draws in a pane of its own under the price. Volume is not
// among them: it is drawn over the candles it belongs to, in the bottom of
// their own plot, so switching it on does not take a fifth of the chart away
// from the thing being watched. See the volume overlay in chart/paint.js.
export const OSCILLATORS = [
  'rsi', 'stoch', 'srsi', 'mfi', 'willr', 'uo', 'aroon', 'cmo', 'macd', 'roc',
  'cmf', 'obv', 'atr', 'adx', 'cci', 'ao', 'trix', 'mom', 'sd', 'vi', 'chop', 'ad', 'pvt',
  'emv', 'vosc', 'rvol', 'fi', 'fund',
]

// A rate is read to the venue's own precision. The compact form every other
// pane uses would turn a settled 0.0048% into 0.005, a number the venue never
// charged.
const percent4 = (v) => `${v.toFixed(4)}%`

// `extra` carries what does not come from the bars: the venue's settled
// funding, fetched separately. See market/funding.js.
export function computeIndicators(bars, indicators, extra = {}) {
  const out = { mas: [], bb: null, don: null, kc: null, st: null, ichi: null, vol: null, oscs: [] }
  if (!indicators || !bars.n) return out
  const { close, high, low, volume, n } = bars

  for (const key of ['ma1', 'ma2', 'ma3']) {
    const c = indicators[key]
    if (!c?.on) continue
    out.mas.push({
      key,
      colour: c.colour,
      label: `${c.kind.toUpperCase()} ${c.period}`,
      values: movingAverage(c.kind, close, n, c.period, volume),
    })
  }
  if (indicators.bb?.on) {
    out.bb = bollinger(close, n, indicators.bb.period, indicators.bb.mult)
  }
  if (indicators.don?.on) out.don = donchian(high, low, n, indicators.don.period)
  if (indicators.kc?.on) {
    const c = indicators.kc
    out.kc = keltnerOf(high, low, close, n, c.period, c.mult, c.atrPeriod)
  }
  if (indicators.st?.on) {
    const c = indicators.st
    out.st = superTrendOf(high, low, close, n, c.period, c.mult)
  }
  if (indicators.ichi?.on) {
    const c = indicators.ichi
    out.ichi = ichimokuOf(high, low, close, n, c.conv, c.base, c.span, c.disp)
  }

  // One spec per pane, in the order the panes are stacked.
  //
  // Each carries its own scale, because these do not share one. A stochastic is read
  // against 80 and 20 on a fixed 0-to-100 rule and must never be auto-fitted; a MACD
  // has no natural range at all and must always be. Writing that down per indicator
  // is what keeps the painting loop below from having an opinion about any of them.
  const push = (key, spec) => out.oscs.push({ key, colour: indicators[key].colour, ...spec })

  // Volume, in its own pane and drawn as bars.
  //
  // Straight off the bar: this is the exchange's own volume, the same number
  // the VWAP divides by, with nothing inferred and nothing smoothed. The
  // colour is candleUp's, so a volume bar and the candle above it can never
  // disagree about which way that bar went, they are one rule, read twice.
  //
  // Volume, which is drawn over the candles rather than under them and so is
  // not pushed onto the pane list. Its floor is zero wherever it is drawn:
  // volume is a quantity, not a deviation, and a fitted floor would draw the
  // quietest bar on screen as nothing at all.
  if (indicators.vol?.on) {
    const side = new Array(n)
    for (let i = 0; i < n; i++) side[i] = candleUp(bars, i)
    out.vol = { hist: volume, side }
  }
  if (indicators.atr?.on) {
    const c = indicators.atr
    push('atr', { label: `ATR ${c.period}`, lines: [atrOf(high, low, close, n, c.period)] })
  }
  if (indicators.adx?.on) {
    const c = indicators.adx
    const d = dmiOf(high, low, close, n, c.period)
    push('adx', {
      label: `ADX ${c.period}`,
      lines: [d.adx, d.plusDI, d.minusDI],
      lineColours: [indicators.adx.colour, T.up, T.down],
      fixed: [0, 100],
      guides: [20, 40],
    })
  }
  if (indicators.cci?.on) {
    const c = indicators.cci
    push('cci', {
      label: `CCI ${c.period}`,
      lines: [cciOf(high, low, close, n, c.period)],
      guides: [-100, 100],
      zero: true,
    })
  }
  if (indicators.srsi?.on) {
    const c = indicators.srsi
    const sr = stochRsiOf(close, n, c.rsiPeriod, c.period, c.smooth, c.dPeriod)
    push('srsi', {
      label: `Stoch RSI ${c.rsiPeriod} ${c.period}`,
      lines: [sr.k, sr.d],
      fixed: [0, 100],
      guides: [20, 80],
      shade: [80, 20],
    })
  }
  if (indicators.ao?.on) {
    push('ao', { label: 'AO', lines: [], hist: awesomeOf(high, low, n), zero: true })
  }
  if (indicators.trix?.on) {
    const c = indicators.trix
    push('trix', { label: `TRIX ${c.period}`, lines: [trixOf(close, n, c.period)], zero: true })
  }
  if (indicators.mom?.on) {
    const c = indicators.mom
    push('mom', {
      label: `Momentum ${c.period}`,
      lines: [momentumOf(close, n, c.period)],
      zero: true,
    })
  }
  if (indicators.sd?.on) {
    const c = indicators.sd
    push('sd', { label: `StdDev ${c.period}`, lines: [stdevOf(close, n, c.period)], base0: true })
  }
  if (indicators.vi?.on) {
    const c = indicators.vi
    const v = vortexOf(high, low, close, n, c.period)
    push('vi', {
      label: `Vortex ${c.period}`,
      lines: [v.plus, v.minus],
      lineColours: [T.up, T.down],
    })
  }
  if (indicators.chop?.on) {
    const c = indicators.chop
    push('chop', {
      label: `Chop ${c.period}`,
      lines: [choppinessOf(high, low, close, n, c.period)],
      fixed: [0, 100],
      guides: [38.2, 61.8],
    })
  }
  if (indicators.ad?.on) {
    push('ad', { label: 'A/D', lines: [accDistOf(high, low, close, volume, n)] })
  }
  if (indicators.pvt?.on) {
    push('pvt', { label: 'PVT', lines: [pvtOf(close, volume, n)] })
  }
  if (indicators.emv?.on) {
    const c = indicators.emv
    push('emv', {
      label: `EMV ${c.period}`,
      lines: [emvOf(high, low, volume, n, c.period)],
      zero: true,
    })
  }
  if (indicators.vosc?.on) {
    const c = indicators.vosc
    push('vosc', {
      label: `Vol Osc ${c.fast} ${c.slow}`,
      lines: [volumeOscOf(volume, n, c.fast, c.slow)],
      zero: true,
    })
  }
  // Relative volume, as bars from nothing in the candles' own two colours, the
  // way volume is drawn, with the usual (1) and twice it (2) ruled across.
  //
  // On a scale fixed at nothing to five times the usual. Fitted, one bar of
  // ten times pressed the two rules into the bottom few pixels with their
  // labels on top of each other, which is the part of the pane that is read.
  // Anything past five reaches the top: a bar there is a spike, and the
  // reading says how big.
  if (indicators.rvol?.on) {
    const c = indicators.rvol
    const side = new Array(n)
    for (let i = 0; i < n; i++) side[i] = candleUp(bars, i)
    push('rvol', {
      label: `RVOL ${c.period}`,
      lines: [],
      hist: relativeVolumeOf(volume, n, c.period),
      histSide: side,
      fixed: [0, 5],
      guides: [1, 2],
      format: (v) => `${v.toFixed(2)}x`,
    })
  }
  if (indicators.fi?.on) {
    const c = indicators.fi
    push('fi', {
      label: `Force ${c.period}`,
      lines: [forceIndexOf(close, volume, n, c.period)],
      zero: true,
    })
  }
  if (indicators.rsi?.on) {
    const c = indicators.rsi
    push('rsi', {
      label: `RSI ${c.period}`,
      lines: [rsiOf(close, n, c.period)],
      fixed: [0, 100],
      guides: [70, 30],
      shade: [70, 30],
    })
  }
  if (indicators.stoch?.on) {
    const c = indicators.stoch
    const st = stochastic(high, low, close, n, c.period, c.smooth, c.dPeriod)
    push('stoch', {
      label: `STOCH ${c.period} ${c.smooth} ${c.dPeriod}`,
      lines: [st.k, st.d],
      lineColours: [null, T.dim],
      fixed: [0, 100],
      guides: [80, 20],
      shade: [80, 20],
    })
  }
  if (indicators.mfi?.on) {
    const c = indicators.mfi
    push('mfi', {
      label: `MFI ${c.period}`,
      lines: [mfiOf(high, low, close, volume, n, c.period)],
      fixed: [0, 100],
      guides: [80, 20],
      shade: [80, 20],
    })
  }
  if (indicators.willr?.on) {
    const c = indicators.willr
    push('willr', {
      label: `%R ${c.period}`,
      lines: [williamsR(high, low, close, n, c.period)],
      fixed: [-100, 0],
      guides: [-20, -80],
      shade: [-20, -80],
    })
  }
  if (indicators.macd?.on) {
    const c = indicators.macd
    const m = macdOf(close, n, c.fast, c.slow, c.signal)
    push('macd', {
      label: `MACD ${c.fast} ${c.slow} ${c.signal}`,
      lines: [m.line, m.sig],
      lineColours: [null, T.dim],
      hist: m.hist,
      zero: true,
    })
  }
  if (indicators.roc?.on) {
    const c = indicators.roc
    push('roc', { label: `ROC ${c.period}`, lines: [rocOf(close, n, c.period)], zero: true })
  }
  if (indicators.cmf?.on) {
    const c = indicators.cmf
    push('cmf', {
      label: `CMF ${c.period}`,
      lines: [cmfOf(high, low, close, volume, n, c.period)],
      fixed: [-1, 1],
      zero: true,
    })
  }
  if (indicators.aroon?.on) {
    const c = indicators.aroon
    const a = aroonOf(high, low, n, c.period)
    push('aroon', {
      label: `Aroon ${c.period}`,
      lines: [a.up, a.down],
      lineColours: [T.up, T.down],
      fixed: [0, 100],
      guides: [70, 30],
    })
  }
  if (indicators.uo?.on) {
    const c = indicators.uo
    push('uo', {
      label: `UO ${c.fast} ${c.mid} ${c.slow}`,
      lines: [ultimateOf(high, low, close, n, c.fast, c.mid, c.slow)],
      fixed: [0, 100],
      guides: [70, 30],
      shade: [70, 30],
    })
  }
  if (indicators.cmo?.on) {
    const c = indicators.cmo
    push('cmo', {
      label: `CMO ${c.period}`,
      lines: [cmoOf(close, n, c.period)],
      fixed: [-100, 100],
      guides: [50, -50],
      zero: true,
    })
  }
  if (indicators.obv?.on) {
    push('obv', { label: 'OBV', lines: [obvOf(close, volume, n)] })
  }
  if (indicators.fund?.on) {
    const step = bars.step
    const closeAt = bars.times
      ? (i) => (i + 1 < n ? barTime(bars, i + 1) : Infinity)
      : (i) => barTime(bars, i) + step
    push('fund', {
      label: 'Funding',
      lines: [settledFunding(extra.funding, n, closeAt)],
      zero: true,
      format: percent4,
    })
  }
  return out
}

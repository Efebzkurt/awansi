import { formatTime, fmt } from '../../../shared/lib/format.js'
import { barTime } from '../../market/series.ts'

// The candle under the pointer, read out over the top of the chart.
export default function Ohlc({ bars, hovered, dp }) {
  return (
    <div className="ohlc">
      <span className="ohlc-time">
        {formatTime(barTime(bars, hovered))}
      </span>
      <span>O <b>{fmt(bars.open[hovered], dp)}</b></span>
      <span>H <b>{fmt(bars.high[hovered], dp)}</b></span>
      <span>L <b>{fmt(bars.low[hovered], dp)}</b></span>
      <span>C <b>{fmt(bars.close[hovered], dp)}</b></span>
      <span className="ohlc-vol">V {fmt(bars.volume[hovered], 1)}</span>
      {/* The VWAP and its sigma used to sit here, and they were the two
          figures on this row that are not the bar: everything else is what
          the exchange printed between one timestamp and the next, and those
          two were an indicator's reading smuggled in beside them. The line
          is on the chart, its value is in the legend and on the price axis,
          and this row is the candle. */}
      {hovered === bars.formingIndex && <span className="ohlc-live">Forming</span>}
    </div>
  )
}

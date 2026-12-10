// Funding & open interest: what holding one market costs, and how much of it is held.
//
// A widget of its own with its own pair. The live figures are one frame from
// the venue, the asset context Hyperliquid pushes per market: the funding
// rate, open interest, the mark and the oracle, the day's volume and the
// price a day ago. A charted market's comes with its feed; any other comes
// off the daemon's mark board, which follows the same frame. See marksWanted
// in useSeries.js.
//
// The one thing asked for is the settled history under the rate, the same
// /api/funding-history the chart's funding pane reads, refreshed every five
// minutes and cached by the daemon for a minute, so a widget and a pane on the
// same market cost the venue one request between them.
//
// Funding is never green or red here. A positive rate costs longs and pays
// shorts, so the colour for "up" would be good news to one side and bad to the
// other; the positions row keeps it white for the same reason. Its sign is the
// plus or minus, and in the history, whether a bar stands above zero or hangs
// below it.

import { useMemo, useState } from 'react'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'
import PairSelect from '../../shared/ui/PairSelect.jsx'
import EmptyState from '../../shared/ui/EmptyState.jsx'
import { fmt } from '../../shared/lib/format.js'
import { until, useNow } from '../account/blotter/helpers.js'
import { useFundingHistory } from './funding.js'
import { fundingBars, marketStats, meanRate, short, signedPct, whoPays } from './marketStats.js'

const toneOf = (v) => (!Number.isFinite(v) || v === 0 ? '' : v > 0 ? 'up' : 'down')
const sideOf = (v) => (!Number.isFinite(v) || v === 0 ? '' : v > 0 ? 'above' : 'below')

const DAY_MS = 86400000
const HISTORY_DAYS = 3

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Day, month and the hour in UTC, the clock the candles and the venue's
// settlements are both stamped in.
function stamp(ms) {
  const d = new Date(ms)
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:${mm}`
}

export default function FundingStats({ frame, symbol, setSymbol, venue, watch, funding, inst, link = null, pairLocked = false, onPair = null }) {
  const s = marketStats(funding)
  const now = useNow(s?.nextMS > 0)
  const pdp = inst?.price_dp ?? 2
  const base = inst?.base || ''

  return (
    <WidgetFrame {...frame} className="wf-fstat">
      <div className="wf-pane fstat-body">
        <PairSelect
          symbol={symbol}
          onPick={setSymbol}
          venue={venue}
          watch={watch}
          label="change the market the funding is for"
          link={link}
          locked={pairLocked}
          onPress={onPair}
        />

        {!s ? (
          <EmptyState className="fstat-empty" mark="rate">No funding data for {symbol} yet.</EmptyState>
        ) : (
          <>
            <div className="fstat-head">
              <span className="fstat-label">
                Funding rate{s.intervalH > 0 ? ` (${s.intervalH}h)` : ''}
              </span>
              <b className="fstat-rate">{signedPct(s.rate, 4)}</b>
              <span className="fstat-sub">
                {Number.isFinite(s.yearly) ? `${signedPct(s.yearly, 2)} a year` : 'No yearly figure'}
              </span>
              <span className="fstat-sub">{whoPays(s.rate)}</span>
              {s.nextMS > 0 && (
                <span className="fstat-next">
                  <span className="dim">Next charge in</span> <b>{until(s.nextMS, now)}</b>
                </span>
              )}
            </div>

            <History rate={s.rate} symbol={symbol} venue={venue} />

            <dl className="fact-grid fstat-facts">
              <dt>Open interest</dt>
              <dd>{s.oi > 0 ? `${short(s.oi)} ${base}` : '-'}</dd>
              <dt>Open interest value</dt>
              <dd>{Number.isFinite(s.oiValue) ? `$${short(s.oiValue)}` : '-'}</dd>
              <dt>Mark</dt>
              <dd>{s.mark > 0 ? fmt(s.mark, pdp) : '-'}</dd>
              <dt>Oracle</dt>
              <dd>{s.oracle > 0 ? fmt(s.oracle, pdp) : '-'}</dd>
              <dt>Mark vs oracle</dt>
              <dd className={toneOf(s.basis)}>{signedPct(s.basis, 3)}</dd>
              {/* The mark against the price a day ago, the venue's prev_day.
                  "24h change" left open whether it was the price or the
                  funding rate that had moved, on a widget about funding. */}
              <dt>Price (24h)</dt>
              <dd className={toneOf(s.dayChange)}>{signedPct(s.dayChange, 2)}</dd>
              <dt>Volume (24h)</dt>
              <dd>{Number.isFinite(s.dayVolume) ? `$${short(s.dayVolume)}` : '-'}</dd>
            </dl>
          </>
        )}
      </div>
    </WidgetFrame>
  )
}

// The last three days' settled rates as bars either side of zero, with the
// rate quoted now as an outlined bar at the end, since it is not charged yet.
// The figure over it is the average, or the bar under the pointer.
function History({ rate, symbol, venue }) {
  const [hover, setHover] = useState(-1)
  const nowMS = Date.now()
  const events = useFundingHistory({ venue, symbol, fromMS: nowMS - HISTORY_DAYS * DAY_MS, on: true })
  const bars = useMemo(
    () => fundingBars(events, nowMS, HISTORY_DAYS, 1),
    // The bars move on with a new answer, not with the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events],
  )
  if (!bars || bars.length === 0) return null

  const avg = meanRate(bars)
  const slots = bars.length + 2
  const all = [...bars.map((b) => b.rate), rate, 0]
  const hi = Math.max(...all)
  const lo = Math.min(...all)
  const span = hi - lo || 1e-9
  const y = (v) => 4 + ((hi - v) / span) * 92
  const zero = y(0)
  const bar = (v) => ({ y: Math.min(y(v), zero), height: Math.max(0.8, Math.abs(y(v) - zero)) })

  const shown = hover < 0
    ? { when: 'Last 3 days, average', rate: avg }
    : hover < bars.length
      ? { when: stamp(bars[hover].t), rate: bars[hover].rate }
      : { when: 'Next, estimated', rate }

  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect()
    const at = ((e.clientX - box.left) / box.width) * slots
    setHover(at >= bars.length + 0.5 ? bars.length : Math.min(bars.length - 1, Math.max(0, Math.floor(at))))
  }

  return (
    <div className="fstat-hist">
      <div className="fstat-read">
        <span className="dim">{shown.when}</span>
        <b>{signedPct(shown.rate, 4)}</b>
      </div>
      <svg
        className="fstat-plot"
        viewBox={`0 0 ${slots} 100`}
        preserveAspectRatio="none"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(-1)}
        role="img"
        aria-label={`Settled funding over the last three days, averaging ${signedPct(avg, 4)}`}
      >
        {bars.map((b, i) => (
          <rect
            key={b.t}
            className={`fstat-bar ${sideOf(b.rate)} ${hover === i ? 'on' : ''}`}
            x={i + 0.15}
            width={0.7}
            {...bar(b.rate)}
          />
        ))}
        <rect
          className={`fstat-bar next ${sideOf(rate)} ${hover === bars.length ? 'on' : ''}`}
          x={bars.length + 0.9}
          width={0.9}
          vectorEffect="non-scaling-stroke"
          {...bar(rate)}
        />
        <line className="fstat-zero" x1="0" x2={slots} y1={zero} y2={zero} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  )
}

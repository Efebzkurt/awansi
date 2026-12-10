// Trades: every print on one market as it happens, newest first.
//
// A widget of its own with its own pair, like the book. The prints come from
// the daemon's watchlist board, which already follows trades on every market
// somebody lists, so a market already on a list costs the venue nothing more
// and one that is not costs one subscription however many tabs pick it. See
// internal/feed/tape.go.
//
// Above the list, what was bought against what was sold in the last minute;
// whether sizes are written in dollars or in the coin; and the smallest print
// the list shows, which is the reader's to set: a big print on BTC is a small
// fortune on a coin trading a thousandth of its volume.

import { useMemo } from 'react'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'
import PairSelect from '../../shared/ui/PairSelect.jsx'
import Picker from '../../shared/ui/Picker.jsx'
import EmptyState from '../../shared/ui/EmptyState.jsx'
import { fmt } from '../../shared/lib/format.js'
import { useNow } from '../account/blotter/helpers.js'
import {
  MAX_LINES, MIN_LINES, clockOf, flow, listed, notional, sizeText, withMax, withMin,
} from './tape.js'

// The lines are round, so they are written without a decimal: $100K, $1M.
const round = (v) => (v >= 1e6 ? `$${v / 1e6}M` : `$${v / 1e3}K`)

// One list, two choices: the smallest print shown and the largest, each a
// group of its own. A row's value says which end it sets, "min:10000".
const sizeOptions = [
  ...MIN_LINES.map((v) => ({ value: `min:${v}`, group: 'min', label: v ? `${round(v)}+` : 'No minimum' })),
  ...MAX_LINES.map((v) => ({ value: `max:${v}`, group: 'max', label: v ? `Under ${round(v)}` : 'No maximum' })),
]
const sizeGroups = { min: 'Minimum', max: 'Maximum' }

// What the size button says for a range: "All sizes", "$10K+", "Under $50K",
// or "$10K-$100K" for both ends.
export function sizeRangeText(min, max) {
  if (min > 0 && max > 0) return `${round(min)}-${round(max)}`
  if (min > 0) return `${round(min)}+`
  if (max > 0) return `Under ${round(max)}`
  return 'All sizes'
}
const sideOptions = [
  { value: 'buy', label: 'Buys' },
  { value: 'sell', label: 'Sells' },
  { value: 'all', label: 'Buys-Sells' },
]

// What the list says when nothing is on it, in the blotter's words: "No
// trades yet.", or with a filter on, "No sells of $500K or more yet.", "No
// buys under $10K yet.", "No trades from $10K to $100K yet."
export function nothingListed(side = 'all', min = 0, max = 0) {
  const what = side === 'buy' ? 'buys' : side === 'sell' ? 'sells' : 'trades'
  const size = min > 0 && max > 0 ? ` from ${round(min)} to ${round(max)}`
    : min > 0 ? ` of ${round(min)} or more`
      : max > 0 ? ` under ${round(max)}`
        : ''
  return `No ${what}${size} yet.`
}

export default function TradesTape({
  frame, symbol, setSymbol, venue, watch, tape, inst, link = null,
  min = 0, setMin, max = 0, setMax, side = 'all', setSide, unit = 'usd', setUnit, tipFor,
  pairLocked = false, onPair = null,
}) {
  const now = useNow(true)
  const prints = useMemo(() => tape?.prints || [], [tape])
  const split = useMemo(() => flow(prints, now), [prints, now])
  const shown = useMemo(() => listed(prints, { min, max, side }), [prints, min, max, side])
  // A row sets one end of the range, and gives up the other where the two
  // would hold nothing between them. See withMin.
  const pickSize = (v) => {
    const [end, n] = String(v).split(':')
    const next = end === 'max' ? withMax({ min, max }, Number(n)) : withMin({ min, max }, Number(n))
    setMin?.(next.min)
    setMax?.(next.max)
  }
  const pdp = inst?.price_dp ?? 2
  const qdp = Math.min(inst?.qty_dp ?? 4, 4)
  const share = Number.isFinite(split.share) ? split.share : null
  // The coin is named for what it is, BTC or AAVE, rather than as "coin".
  const coin = inst?.base || 'Coin'
  const other = unit === 'coin' ? 'dollars' : coin

  return (
    <WidgetFrame {...frame} className="wf-tape">
      <div className="wf-pane tape-body">
        <PairSelect
          symbol={symbol}
          onPick={setSymbol}
          venue={venue}
          watch={watch}
          label="change the market the trades are for"
          link={link}
          locked={pairLocked}
          onPress={onPair}
        />

        {/* Which prints the list shows: the side, then the size range. */}
        <div className="tape-controls">
          <Picker
            className="sel-btn sel-sm"
            value={side}
            onChange={setSide}
            label="Show buys, sells or both"
            options={sideOptions}
            tipFor={tipFor}
          />
          <Picker
            className="sel-btn sel-sm"
            align="right"
            onChange={pickSize}
            label="Show only prints of these sizes"
            options={sizeOptions}
            groupLabels={sizeGroups}
            chosen={(v) => v === `min:${min}` || v === `max:${max}`}
            shows={sizeRangeText(min, max)}
            tipFor={tipFor}
          />
        </div>

        {/* The last minute's buying against its selling, by value, over every
            print whatever the side and the sizes, the width of the widget
            under the pickers. */}
        <div className="tape-flow" aria-label="Bought against sold in the last minute">
          <div className="tape-flow-figs">
            <span className="buy">{share == null ? '-' : `${Math.round(share * 100)}%`}</span>
            <span className="dim">1m flow</span>
            <span className="sell">{share == null ? '-' : `${100 - Math.round(share * 100)}%`}</span>
          </div>
          <div className={`tape-flow-bar${share == null ? ' idle' : ''}`}>
            <i style={{ width: `${share == null ? 50 : share * 100}%` }} />
          </div>
        </div>

        <div className="tape-cols">
          <span>Price</span>
          {/* The size column says what it is written in, and that unit is the
              button: pressed, it turns the column to the other, dollars to
              the coin and back. */}
          <span className="tape-size-head">
            Size
            <button
              type="button"
              className="sel-btn sel-sm tape-unit"
              onClick={() => setUnit?.(unit === 'coin' ? 'usd' : 'coin')}
              aria-label={`Show sizes in ${other}`}
              {...(tipFor ? tipFor(`Show in ${other}`) : {})}
            >
              {unit === 'coin' ? coin : '$'}
            </button>
          </span>
          <span>Time</span>
        </div>
        <div className="tape-list" role="list" aria-label={`Trades on ${symbol}`}>
          {shown.length === 0 && (
            <EmptyState className="tape-empty" mark="order">
              {prints.length === 0 ? nothingListed() : nothingListed(side, min, max)}
            </EmptyState>
          )}
          {shown.map((p) => (
            <div
              key={p.seq}
              role="listitem"
              className={`tape-row ${p.side === 'buy' ? 'buy' : 'sell'}`}
              // The unit not shown, on hover: the coin amount behind a dollar
              // figure, or the dollars behind a coin amount.
              title={unit === 'coin' ? `$${fmt(notional(p), 0)}` : `${fmt(p.qty, qdp)} ${coin}`}
            >
              <span className="tape-px">{fmt(p.price, pdp)}</span>
              <span className="tape-qty">{sizeText(p, unit, qdp)}</span>
              <span className="tape-at">{clockOf(p.at_ms)}</span>
            </div>
          ))}
        </div>
      </div>
    </WidgetFrame>
  )
}

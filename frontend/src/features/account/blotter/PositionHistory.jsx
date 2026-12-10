import { useId, useState } from 'react'
import { exact, isNegative, isZero, rounded, signed, signedRounded } from '../../../shared/lib/decimal.js'
import { baseOf, quoteOf, shownSymbol } from '../../../shared/lib/symbol.js'
import { DATE_LOCALE } from '../../../shared/lib/format.js'
import { Icon } from '../../../shared/ui/Icons.jsx'
import { VenueMark } from './VenueMark.jsx'
import { ListSkeleton, stamp } from './History.jsx'
import PositionChart from './PositionChart.jsx'
import { ShareButton, closedCard } from '../SharePosition.jsx'

// The position history tab: every position taken back to flat, one row each.
//
// A position is one per market, from the fill that opened it from flat to the
// fill that took it back to flat. Buying more of what is held adds to it,
// selling part leaves it open; see internal/account/positions.go, where the
// rule is kept and tested. Every figure is the venue's own, added up, and
// drawn as `exact` writes it.
//
// Drawn as the trade history's rows are, so the two tabs read alike: the
// market, which way it went and what it made, the three things a list of
// positions is scanned for. Everything else about a position is one press
// away, opened under its row, rather than nine more columns on every row:
// its figures, and under them the chart of the candles it was held through
// with each fill marked. See PositionChart.jsx.

/** How long a position was held: the largest two units, or under a minute. */
export function lasting(ms) {
  const m = Math.floor(ms / 60000)
  if (m < 1) return 'under a minute'
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  const mm = m % 60
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`
  if (h > 0) return mm > 0 ? `${h}h ${mm}m` : `${h}h`
  return `${mm}m`
}

/** A figure with its unit after it, small and dim, as the history rows do. */
function withUnit(text, unit) {
  if (!unit || text === '-') return text
  return <>{text}<em className="ord-trg">{unit}</em></>
}

/**
 * A signed amount of money to the cent, green or red for what it did, plain
 * for none, and to the exchange's last digit under the pointer.
 */
function Signed({ value, unit, tipFor }) {
  const zero = !value || isZero(value)
  return (
    <span className={zero ? '' : isNegative(value) ? 'down' : 'up'} {...(zero ? {} : tipFor(`${signed(value)} ${unit}`))}>
      {withUnit(zero ? '0.00' : signedRounded(value), unit)}
    </span>
  )
}

export function PositionHistoryCols() {
  return (
    <div className="ord-row hist-pos ord-cols micro dim">
      <span>Market</span>
      <span>Direction</span>
      <span>Realized PnL</span>
      <span aria-hidden="true" />
    </div>
  )
}

export function PositionHistoryRow({ p, venue, tipFor, assetsFor, onShare }) {
  const [open, setOpen] = useState(false)
  const more = useId()
  const a = assetsFor?.(p.symbol)
  const base = a?.base || baseOf(p.symbol)
  const quote = a?.quote || quoteOf(p.symbol)
  const long = p.side === 'long'
  const pnlZero = !p.realized_pnl || isZero(p.realized_pnl)
  const details = [
    ['Opened', <span key="o" {...tipFor(new Date(p.opened_ms).toLocaleString(DATE_LOCALE))}>{stamp(p.opened_ms)}</span>],
    ['Closed', <span key="c" {...tipFor(new Date(p.closed_ms).toLocaleString(DATE_LOCALE))}>{stamp(p.closed_ms)}</span>],
    ['Lasting', lasting(p.closed_ms - p.opened_ms)],
    ['Closed Vol.', withUnit(exact(p.closed_qty), base)],
    ['Entry Price', exact(p.entry_price)],
    ['Avg. Close Price', exact(p.close_price)],
    ['Max Size', withUnit(exact(p.max_qty), base)],
    // What the realized figure is made of, so the sum on the row can be
    // checked from the three beside it.
    ['Closed PnL', <Signed key="p" value={p.closing_pnl} unit={quote} tipFor={tipFor} />],
    ['Fees', <span key="fe" {...tipFor(`${exact(p.fees || '0')} ${quote}`)}>{withUnit(rounded(p.fees || '0'), quote)}</span>],
    ['Funding', <Signed key="f" value={p.funding} unit={quote} tipFor={tipFor} />],
  ]
  return (
    <>
      <button
        type="button"
        className={`ord-row hist-pos ${long ? 'is-long' : 'is-short'} ${open ? 'open' : ''}`}
        aria-expanded={open}
        aria-controls={more}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="ord-sym">
          <VenueMark venue={p.venue || venue} symbol={p.symbol} coin={base} />
          {shownSymbol(p.symbol)}
        </span>
        {/* White, as the trade history's direction is: the words say which
            way it went, and the colour on the row belongs to what it made. */}
        <span className="ord-side hist-dir">{long ? 'Long' : 'Short'}</span>
        <span className="ord-px">
          <span
            className={`hist-pnl ${pnlZero ? 'zero' : isNegative(p.realized_pnl) ? 'down' : 'up'}`}
            {...(pnlZero ? {} : tipFor(`${signed(p.realized_pnl)} ${quote}`))}
          >
            {withUnit(pnlZero ? '0.00' : signedRounded(p.realized_pnl), quote)}
          </span>
        </span>
        <span className="hist-pos-arrow" aria-hidden="true"><Icon id="chevron" size={14} /></span>
      </button>
      {open && (
        <div id={more} className="hist-pos-open">
          <dl className="hist-pos-more">
            {details.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {onShare && (
            <div className="hist-pos-share">
              <ShareButton symbol={base} label="Share" onClick={() => onShare(closedCard(p, venue, quote))} />
            </div>
          )}
          <PositionChart p={p} venue={venue} />
        </div>
      )}
    </>
  )
}

/** The tab's shape while it is read: its own columns over placeholder rows. */
export function PositionHistorySkeleton() {
  return (
    <ListSkeleton
      label="Reading your positions"
      header={<PositionHistoryCols />}
      rowClass="hist-pos"
      widths={[0.6, 0.4, 0.45, 0]}
    />
  )
}

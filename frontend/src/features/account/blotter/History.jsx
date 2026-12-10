import { exact, isZero, isNegative, signed, rounded, signedRounded } from '../../../shared/lib/decimal.js'
import { VenueMark } from './VenueMark.jsx'
import { nameOf } from '../../../shared/lib/venues.js'
import { baseOf, quoteOf, shownSymbol } from '../../../shared/lib/symbol.js'
import Picker from '../../../shared/ui/Picker.jsx'
import DateRange, { dayOf } from './DateRange.jsx'
import { RANGES } from '../useHistory.js'
import { DATE_LOCALE } from '../../../shared/lib/format.js'
import Segmented from '../../../shared/ui/Segmented.jsx'

// The order and trade history tabs' rows, and what is said above them.
//
// Every figure on these rows is the exchange's own string, through `exact`,
// which drops trailing zeros and groups thousands and does nothing else. None
// of them passes through a float, and none is rounded to the market's price
// precision the way the live tabs round: that precision is how a price is
// drawn, and these are what was charged.

/** A time on a history row: the date, and the clock to the second. */
export function stamp(ms) {
  if (!ms) return '-'
  const d = new Date(ms)
  const two = (n) => String(n).padStart(2, '0')
  const clock = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
  const month = d.toLocaleString('en-US', { month: 'short' })
  const year = d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`
  return `${d.getDate()} ${month}${year} ${clock}`
}

/**
 * Whether an order is a market order sent the way Hyperliquid takes one: a
 * limit priced through the book, immediate or cancel. Its price is only the
 * bound it was allowed to fill within.
 */
function sentAsMarket(o) {
  return o.type === 'Limit' && (o.time_in_force === 'Ioc' || o.time_in_force === 'FrontendMarket')
}

/** An order's type as a person reads it. An unknown word is shown as sent. */
export function typeOf(o) {
  if (sentAsMarket(o)) return 'Market'
  return o.type || '-'
}

/**
 * An order's outcome as a person reads it.
 *
 * Partly filled is said where it happened, because "Cancelled" on an order
 * that bought half of what it asked for is true and leaves out the half that
 * matters.
 */
export function statusOf(o) {
  const part = o.kind === 'order' && !isZero(o.executed_qty) && o.executed_qty !== ''
  switch (o.status) {
    case 'FILLED': return 'Filled'
    case 'CANCELED': return part ? 'Partly Filled, Cancelled' : 'Cancelled'
    case 'EXPIRED': return part ? 'Partly Filled, Expired' : 'Expired'
    case 'REJECTED': return 'Rejected'
    // An order the archive last saw open that the exchange no longer lists.
    case 'GONE': return 'Cancelled or Expired'
  }
  // Hyperliquid's own words, lower camel case. Every way it has of
  // cancelling ends in Canceled and every way of refusing in Rejected. The
  // one refusal worth naming is the $10 minimum, the one a small account meets.
  const s = String(o.status || '')
  if (s === 'filled') return 'Filled'
  if (s === 'triggered') return 'Triggered'
  if (s === 'open') return 'Open'
  if (/anceled$/.test(s)) return part ? 'Partly Filled, Cancelled' : 'Cancelled'
  if (s === 'minTradeNtlRejected') return 'Rejected: under the minimum'
  if (/ejected$/.test(s)) return 'Rejected'
  return s || '-'
}

/** Whether an order's price column should say Market rather than a figure. */
function marketPriced(o) {
  return o.type === 'MARKET' || o.type === 'STOP_MARKET' || o.type === 'TAKE_PROFIT_MARKET'
    || o.type === 'TRAILING_STOP_MARKET' || isZero(o.price) || o.price === ''
    // Hyperliquid's: the market kinds in its words, whose price is the
    // slippage bound and not a level anybody chose.
    || sentAsMarket(o) || o.type === 'Stop Market' || o.type === 'Take Profit Market'
}

export function OrderHistoryCols() {
  return (
    <div className="ord-row hist-ord ord-cols micro dim">
      <span>Time</span>
      <span>Market</span>
      <span>Side</span>
      <span>Type</span>
      <span>Price</span>
      <span>Trigger</span>
      <span>Avg</span>
      <span>Filled / Amount</span>
      <span>Status</span>
    </div>
  )
}

/**
 * The coin and the stablecoin of a market, from the instrument list where the
 * caller has one and from the name where it does not. Empty where neither
 * says, and then the figure goes unlabelled rather than labelled wrong.
 */
function unitsOf(sym, assetsFor) {
  const a = assetsFor?.(sym)
  return { base: a?.base || baseOf(sym), quote: a?.quote || quoteOf(sym) }
}

/** A figure with its unit after it, small and dim, the way the fee wears its. */
function withUnit(text, unit) {
  if (!unit || text === '-') return text
  return <>{text}<em className="ord-trg">{unit}</em></>
}

export function OrderHistoryRow({ o, venue, onVenue, tipFor, assetsFor }) {
  const { base } = unitsOf(o.symbol, assetsFor)
  const long = o.side === 'buy'
  const trig = !isZero(o.trigger_price) && o.trigger_price !== ''
  const filledOf = o.close_position && isZero(o.orig_qty)
    // A close-position target or stop that has not triggered has no amount of
    // its own; the venue sizes it to the position at the moment it fires. Still
    // written as filled over amount, so the column reads one way on every row.
    ? `${exact(o.executed_qty || '0')} / Whole Position`
    : withUnit(`${exact(o.executed_qty || '0')} / ${exact(o.orig_qty)}`, base)
  const flags = [o.reduce_only && 'Reduce Only', o.close_position && 'Close Position'].filter(Boolean)
  return (
    <div className={`ord-row hist-ord ${long ? 'is-long' : 'is-short'}`}>
      <span className="ord-when dim" {...tipFor(`Placed ${new Date(o.created_ms).toLocaleString(DATE_LOCALE)}`)}>
        {stamp(o.created_ms)}
      </span>
      <span className="ord-sym">
        <VenueMark venue={o.venue || venue} symbol={o.symbol} onPick={onVenue} tipFor={tipFor} />
        {shownSymbol(o.symbol)}
      </span>
      <span className={`ord-side ${long ? 'long' : 'short'}`}>{long ? 'BUY' : 'SELL'}</span>
      <span className="ord-kind dim" {...(flags.length ? tipFor(flags.join(', ')) : {})}>
        {typeOf(o)}
        {flags.length > 0 && <em className="hist-flag">{o.close_position ? 'Close' : 'Reduce'}</em>}
      </span>
      <span className="ord-px">{marketPriced(o) ? <span className="dim">Market</span> : exact(o.price)}</span>
      <span className="ord-px">
        {trig ? (
          <>
            {exact(o.trigger_price)}
            {o.working_type && (
              <em className="ord-trg">{o.working_type === 'MARK_PRICE' ? 'mark' : 'last'}</em>
            )}
          </>
        ) : <span className="dim">-</span>}
      </span>
      <span className="ord-px dim">{isZero(o.avg_price) || !o.avg_price ? '-' : exact(o.avg_price)}</span>
      <span className="ord-qty">{filledOf}</span>
      <span
        className={`hist-status st-${(o.status || '').toLowerCase()}`}
        {...(o.status === 'GONE'
          ? tipFor('Hyperliquid keeps only its most recent orders, and this one is no longer among them, so how it ended is not known.')
          : o.actual_order_id ? tipFor(`Placed order ${o.actual_order_id} when it triggered`) : {})}
      >
        {statusOf(o)}
      </span>
    </div>
  )
}

export function TradeHistoryCols() {
  return (
    <div className="ord-row hist-trd ord-cols micro dim">
      <span>Time</span>
      <span>Market</span>
      <span>Direction</span>
      <span>Price</span>
      <span>Amount</span>
      <span>Value</span>
      <span>Fee</span>
      <span>Role</span>
      <span>Realized PnL</span>
    </div>
  )
}

export function TradeHistoryRow({ t, venue, onVenue, tipFor, assetsFor }) {
  const { base, quote } = unitsOf(t.symbol, assetsFor)
  const long = t.side === 'buy'
  const pnlZero = isZero(t.realized_pnl) || !t.realized_pnl
  return (
    <div className={`ord-row hist-trd ${long ? 'is-long' : 'is-short'}`}>
      <span className="ord-when dim" {...tipFor(new Date(t.at_ms).toLocaleString(DATE_LOCALE))}>{stamp(t.at_ms)}</span>
      <span className="ord-sym">
        <VenueMark venue={t.venue || venue} symbol={t.symbol} coin={base} onPick={onVenue} tipFor={tipFor} />
        {shownSymbol(t.symbol)}
      </span>
      {/* What the trade did to the position, Open Long, Close Short, in the
          words Hyperliquid's own history uses. The side where nothing says.
          White, not the bid and ask colours: the words already say which way
          it went, and the colour on this row belongs to what it made. */}
      <span className="ord-side hist-dir">{t.dir || (long ? 'Buy' : 'Sell')}</span>
      <span className="ord-px">{exact(t.price)}</span>
      <span className="ord-qty">{withUnit(exact(t.qty), base)}</span>
      {/* The money on the row to the cent, and to the last digit the
          exchange wrote under the pointer, where a fee is checked against
          the exchange's own app. */}
      <span className="ord-px dim" {...tipFor(`${exact(t.quote_qty)} ${quote}`)}>{withUnit(rounded(t.quote_qty), quote)}</span>
      <span className="ord-px" {...tipFor(`${exact(t.commission)} ${t.commission_asset || ''}`.trim())}>
        {rounded(t.commission)}
        {t.commission_asset && <em className="ord-trg">{t.commission_asset}</em>}
      </span>
      <span className="dim">{t.maker ? 'Maker' : 'Taker'}</span>
      {/* Every fill on a pill: a gain green, a loss red, and one that only
          opened grey, so the column reads as one shape down the list. */}
      <span className="ord-px">
        <span
          className={`hist-pnl ${pnlZero ? 'zero' : isNegative(t.realized_pnl) ? 'down' : 'up'}`}
          {...(pnlZero ? {} : tipFor(`${signed(t.realized_pnl)} ${quote}`))}
        >
          {withUnit(pnlZero ? '0.00' : signedRounded(t.realized_pnl), quote)}
        </span>
      </span>
    </div>
  )
}

export { dayOf }

/**
 * Where the rows on screen start and end.
 *
 * The span the server vouches for, not the one the picker asked for: 3M on an
 * account whose history only reaches back to July starts in July, and says so
 * here rather than in a sentence over the rows. The end is the moment of the
 * last read, which is today. No tip says the time of that read: it named a
 * moment nobody was asking about, over the one control on the line that is
 * pressed most.
 *
 * Until the server vouches for a span, which it does not before its first
 * read of the account has landed, the dates are the window that was asked
 * for, so the reader always knows which days the rows are from.
 *
 * Each date is a button: picking days hands `onPick` a range of its own, in
 * place of the rolling one the picker beside it chose. See DateRange.
 */
export function RangeDates({ covered, span, onPick }) {
  const from = covered ? covered.from_ms : span?.from
  const to = covered ? covered.to_ms : span?.to
  if (!to) return null
  return <DateRange from={from} to={to} onPick={(r) => onPick?.(r)} />
}

/**
 * Which market the history is of: every one, or one.
 *
 * The list is the markets the account has history on, as the server keeps
 * them, so a choice here can never be a market with nothing to show. A market
 * chosen before it was on the list is kept on it rather than dropped from
 * under the reader.
 */
export function MarketFilter({ value, symbols, onChange }) {
  const list = [...new Set([...(symbols || []), ...(value ? [value] : [])])].sort()
  const options = [{ value: '', label: 'All Markets' }, ...list.map((s) => ({ value: s, label: s }))]
  return (
    <div className="hist-market">
      <Picker options={options} value={value} onChange={onChange} label="Market" className="hist-market-btn" />
    </div>
  )
}

/** The range picker, the shape the timeframe buttons wear. */
export function RangePicker({ value, onChange }) {
  return (
    <Segmented options={RANGES} value={value} onChange={onChange} label="range" />
  )
}

/**
 * One notice as a sentence, or nothing for a code this build does not show.
 *
 * read_to, shown_from and unfilled_from are sent and not shown. The dates
 * beside the picker say where the rows start and end, which is what the first
 * two said in a sentence.
 *
 * Of the rest, the cancelled-without-a-fill line
 * was on every order history view about a limit of the exchange's.
 *
 * `what` is "trades" or "orders", which is the only word that differs between
 * the two tabs' versions of each sentence.
 */
export function noticeText(n, what) {
  // The exchange the notice is about, which on a list across every exchange
  // is the only way to tell which one is still reading or could not be reached.
  const name = nameOf(n.venue)
  switch (n.code) {
    case 'reading':
      return `Reading your ${what} from ${name || 'the exchange'}. The first read takes a minute or two.`
    case 'read_failed':
      return `${name || 'The exchange'} could not be reached just now, so this is what was read before.`
    case 'unsupported':
      return `${what === 'trades' ? 'Trade' : what === 'positions' ? 'Position' : 'Order'} history is not available for this exchange yet.`
  }
  return ''
}

export function Notices({ notices, what }) {
  const lines = (notices || []).map((n) => noticeText(n, what)).filter(Boolean)
  if (lines.length === 0) return null
  return (
    <div className="hist-notices" role="status">
      {lines.map((l) => <p key={l}>{l}</p>)}
    </div>
  )
}

// How wide each column's placeholder bar is, as a share of its track. Uneven on
// purpose, because figures are uneven, and a column of identical bars reads as
// a table that has loaded and holds the same value on every row.
const SKEL_ORDER = [0.8, 0.7, 0.55, 0.75, 0.6, 0.55, 0.6, 0.5, 0.55]
const SKEL_TRADE = [0.8, 0.7, 0.55, 0.6, 0.45, 0.6, 0.7, 0.8, 0.5]

/**
 * The shape of the list before the list, while it is read from the exchange.
 *
 * The real label line over rows of the real columns, so the tab is already the
 * shape it will be and nothing moves when the rows land. The bars vary a little
 * from row to row for the same reason the columns do.
 */
export function HistorySkeleton({ what, rows = 6 }) {
  const orders = what === 'orders'
  return (
    <ListSkeleton
      label={`Reading your ${what}`}
      header={orders ? <OrderHistoryCols /> : <TradeHistoryCols />}
      rowClass={orders ? 'hist-ord' : 'hist-trd'}
      widths={orders ? SKEL_ORDER : SKEL_TRADE}
      rows={rows}
    />
  )
}

/**
 * Any blotter list's shape while it is read: its own label line over rows of
 * its own grid. `widths` is one bar per column, as a share of the track.
 */
export function ListSkeleton({ label, header, rowClass, widths, rows = 6 }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      {header}
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className={`ord-row hist-skel-row ${rowClass}`} aria-hidden="true">
          {widths.map((w, c) => (
            <span key={c}>
              <i
                className="skel hist-skel"
                style={{
                  width: `${Math.round((w - ((r * 7 + c * 3) % 5) * 0.06) * 100)}%`,
                  animationDelay: `${(r * 0.12).toFixed(2)}s`,
                }}
              />
            </span>
          ))}
        </div>
      ))}
    </div>
  )
}

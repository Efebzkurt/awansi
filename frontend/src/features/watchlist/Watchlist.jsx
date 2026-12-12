import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import SymbolPicker from '../market/SymbolPicker.jsx'
import { baseOf, dexOf, quoteOf } from '../../shared/lib/symbol.js'
import { moveItem, shiftOf, useReorder } from '../../shared/lib/reorder.js'
import { Icon } from '../../shared/ui/Icons.jsx'
import { CoinIcon } from '../../shared/ui/CoinIcon.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'
import EmptyState from '../../shared/ui/EmptyState.jsx'
import IconButton from '../../shared/ui/IconButton.jsx'
import { useIsPhone } from '../../shared/lib/phone.js'

// The watchlist: what else is moving, while you are looking at one thing.
//
// A panel rather than a dock, because it answers a question you ask a few times
// an hour and not one you read continuously. The book and the ticket earn their
// permanent place on the rail by being part of the trade in front of you; this
// is the list you check before deciding what the next one is about.
//
// Every row is a chart. Clicking one points the active pane at that symbol,
// which is the only reason to keep a list of names on screen at all, a
// watchlist you cannot click is a poster.
//
// The list is a thing you read, and occasionally a thing you change. Those are
// separate modes here: out of edit mode there is nothing on screen that can
// alter it, so twenty rows of "chart this" are not sitting next to twenty rows
// of "delete this" hoping you aim well.

const KEY = 'tb.watchlist.v1'

// Where the panel stops being a table with pictures in it.
//
// Dragging it in is asking for the chart back, so what goes first is the part
// that is decoration. The logo is how you find a row you are not reading, you
// know the shape before you have read the ticker, and it earns its column for
// as long as the list is something you scan. Below this the name itself is down
// to three or four letters and there is no scanning left to do, so the row keeps
// the four things it cannot lose and gives up the fifth.
const NARROW_W = 336

// The copy kept in this browser, one per owner: an account's under its id,
// the signed-out visitor's under "guest". It used to be one key for the whole
// browser, so a signed-out visitor saw the last account's list, and an
// account with nothing on the server yet took the list of whoever had signed
// in here before. That old key is read by nobody now and is removed the first
// time anything is saved.
const keyFor = (owner) => `${KEY}:${owner}`

/** The saved list, or null when there is nothing saved and a seed is wanted. */
export function loadWatchlist(owner) {
  try {
    const raw = JSON.parse(localStorage.getItem(keyFor(owner)) || 'null')
    if (!Array.isArray(raw) || raw.length === 0) return null
    // Anything without a symbol is dropped rather than repaired. This is a file
    // the user can edit, and a row with no symbol is a row that fetches nothing
    // and charts nothing.
    const clean = raw
      .filter((r) => r && typeof r.symbol === 'string' && r.symbol)
      .map((r) => ({
        symbol: String(r.symbol).toUpperCase(),
        // baseOf rather than a USDT-only trim, which is what this was and what
        // stored "BTCUSDC" as a base asset on every USDC row an older build
        // added. A wrong base misses the logo lookup and the lettermark, so
        // repairing it on read is worth more than leaving it wrong forever.
        base: String(r.base || baseOf(r.symbol)).toUpperCase(),
        quote: String(r.quote || quoteOf(r.symbol)).toUpperCase(),
        name: typeof r.name === 'string' ? r.name : '',
      }))
    return clean.length ? clean : null
  } catch {
    return null
  }
}

export function saveWatchlist(owner, rows) {
  try {
    localStorage.setItem(keyFor(owner), JSON.stringify(rows))
    localStorage.removeItem(KEY)
  } catch {
    /* private mode; the list lasts as long as the page does */
  }
}

// The prices arrive rather than being fetched.
//
// This polled /api/tickers every five seconds, which meant a row could be five
// seconds behind the chart beside it, and a price that moved and came back
// inside one poll was a price that never moved. They are pushed over the tab's own socket now,
// four times a second, off the all-market book ticker the daemon holds; see
// feed.Board for why it is the book and not the venue's own ticker stream.
export default function Watchlist({
  rows, tickers, instruments, onChange, onPick, onClose, current, venue = '',
  // The widget around it: its tab, full screen, the drag that moves it, and the
  // width it was dragged to, which is what decides whether the logos fit.
  frame = {}, width,
  // Whether this account may change the list, and what to say when it may not.
  // Reading the watchlist is free, it is market data, and the terminal shows
  // market data to anybody. Keeping your own is part of the account, so it is
  // behind the same gate the ticket is: signed in. The edit button stays on screen rather than vanishing, because a
  // control that is missing teaches nothing about how to have it.
  canEdit = true, onLocked,
}) {
  // Two states rather than one, because editing and searching are different
  // things: edit mode turns the list into something that can be changed, and
  // the search is one of the changes it can then take.
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const phone = useIsPhone()
  const [tip, tipFor] = useTips()

  // No click-away and no Escape. Those belong to a sheet laid over the terminal;
  // this is one of its columns, and a column that folded itself away because you
  // clicked the chart beside it would be unusable.

  const have = useMemo(() => new Set(rows.map((r) => r.symbol)), [rows])

  // Both check the gate again rather than trusting that the controls are put
  // away. Edit mode is state, and state can outlive the thing that allowed it.
  const add = (symbol) => {
    setAdding(false)
    if (!canEdit || have.has(symbol)) return
    // The instrument's own answer where the list has arrived, which it has by
    // the time anybody has opened the picker, and the name read off the symbol
    // otherwise. The base has to be the asset and not the contract: it is what
    // /api/coin-icon is keyed by, so a row added as "BTCUSDC" drew a lettermark
    // where every other row has a logo.
    const inst = instruments?.[symbol]
    onChange([...rows, {
      symbol,
      base: String(inst?.base || baseOf(symbol)).toUpperCase(),
      quote: String(inst?.quote || quoteOf(symbol)).toUpperCase(),
      // What a share or a metal is called, Tesla or Gold, which xyz's
      // markets carry. A coin's name comes from the market cap ranking.
      name: inst?.name || '',
    }])
  }
  const remove = (symbol) => {
    if (!canEdit) return
    onChange(rows.filter((r) => r.symbol !== symbol))
  }
  // The order is the user's, carried row by row in edit mode: pressed and moved
  // with a mouse, held and moved with a finger, or Alt and an arrow from the
  // keyboard.
  const move = (from, to) => {
    if (!canEdit || to < 0 || to >= rows.length) return
    onChange(moveItem(rows, from, to))
  }
  const listRef = useRef(null)
  // Off the width drawn, not the width kept. A row short of room draws the
  // list under its kept width (see dock.css), and a list kept at 412 but drawn
  // at 272 laid out the wide columns in the narrow box: the figures ran into
  // the names.
  const drawn = useDrawnWidth(listRef)
  const shown = drawn ?? width
  const narrow = shown != null && shown < NARROW_W
  const { drag, press } = useReorder({ listRef, enabled: editing && canEdit, onMove: move })

  // Leaving edit mode puts the search away with it: an open search over a list
  // that is no longer editable is a control that does nothing.
  const toggleEdit = () => {
    if (!canEdit) {
      onLocked?.()
      return
    }
    setEditing((e) => {
      if (e) setAdding(false)
      return !e
    })
  }

  // Signing out while the panel is open closes it here rather than leaving
  // crosses on rows they no longer remove.
  useEffect(() => {
    if (canEdit) return
    setEditing(false)
    setAdding(false)
  }, [canEdit])

  // Closed from the frame's own cross, which is hidden while editing: a cross
  // beside the tick reads as "discard these changes", when it only takes the
  // list off the desk and the changes are already saved. The tick is the way
  // out of edit mode.
  const close = frame.onClose || onClose
  return (
    <WidgetFrame
      {...frame}
      title="Watchlist"
      className={`watch${editing ? ' editing reorder-editing' : ''}${drag ? ' reorder-carrying' : ''}${narrow ? ' narrow' : ''}`}
      width={width}
      onClose={editing ? null : close}
      closeLabel="hide the watchlist"
      actions={(
        <>
          <span className="watch-count dim">{rows.length}</span>
          {/* Add is offered only while editing, for the same reason the crosses
              are: out of edit mode this panel is a thing you read and click. */}
          {editing && (
            <IconButton
              className="wf-btn"
              toggle
              on={adding}
              onClick={() => setAdding((a) => !a)}
              label="add a symbol"
              icon={<Icon id="plus" size={14} />}
            />
          )}
          <IconButton
            className="wf-btn"
            toggle
            on={editing}
            onClick={toggleEdit}
            label={editing ? 'done editing' : 'edit the list'}
            icon={<Icon id={editing ? 'check' : 'edit'} size={14} />}
          />
        </>
      )}
    >

      {adding && (
        <div className="watch-pick">
          {/* The whole screen on a phone, as the chart's market list is. */}
          <SymbolPicker
            value=""
            venue={venue}
            onPick={add}
            onClose={() => setAdding(false)}
            full={phone}
            title="Add to Watchlist"
          />
        </div>
      )}

      <div className="watch-list" ref={listRef}>
        {/* What the three number columns are.

            They were four columns of unlabelled figures, which is readable only
            once you already know what they are: a coin at 0.42, -0.0031 and
            -0.73% is three numbers and no way to tell which of them is the
            price. The heading costs one row of a panel that scrolls.

            "24h" and not "today", because that is what the daemon sends: the
            trailing twenty-four hours, not the move since midnight in anybody's
            timezone. See the note on Change in internal/domain/trading.go. The
            tips say the whole of it for anyone who hovers. */}
        {rows.length > 0 && (
          <div className="watch-cols">
            {!narrow && <span />}
            <span>Market</span>
            <span {...tipFor('Change over the trailing 24 hours, in the quote currency')}>24h $</span>
            <span {...tipFor('Change over the trailing 24 hours, as a percentage')}>24h %</span>
            <span {...tipFor('Last traded price')}>Price</span>
          </div>
        )}
        {rows.length === 0 && (
          <EmptyState className="watch-empty" mark="list">
            Nothing on the list. Use the edit button to add a symbol.
          </EmptyState>
        )}
        {rows.map((r, i) => (
          <Row
            key={r.symbol}
            // A row saved before its market had a name, or added before the
            // list arrived, takes the instrument's name now that it has one.
            row={r.name ? r : { ...r, name: instruments?.[r.symbol]?.name || '' }}
            t={tickers?.[r.symbol]}
            dp={instruments?.[r.symbol]?.price_dp}
            on={r.symbol === current}
            editing={editing}
            narrow={narrow}
            onPick={() => onPick(r.symbol)}
            onRemove={() => remove(r.symbol)}
            carried={drag?.from === i}
            offset={!drag ? 0 : drag.from === i ? drag.dy : shiftOf(i, drag.from, drag.over, drag.height)}
            onPress={press(i)}
            onStep={(d) => move(i, i + d)}
          />
        ))}
      </div>

      <Tip tip={tip} />
    </WidgetFrame>
  )
}

// The two change columns hold their colour, the day's direction, and nothing
// else: they do not light up on each print. A glow on every trade across twenty
// rows read as the figures changing weight and colour while being read.
function Row({
  row, t, dp, on, editing, narrow, onPick, onRemove, carried, offset, onPress, onStep,
}) {
  const pct = t?.change_pct
  const dir = pct == null ? '' : pct >= 0 ? 'up' : 'down'
  // Alt and an arrow carries the focused row one place, the keyboard's way to
  // do what the pointer does by carrying it. Focus stays on the row, so the
  // key can be pressed again to keep it going.
  const onKeyDown = (e) => {
    if (!editing || !e.altKey) return
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    onStep(e.key === 'ArrowUp' ? -1 : 1)
  }
  return (
    <div
      className={`watch-row${on ? ' on' : ''}${carried ? ' reorder-carried' : ''}`}
      data-reorder-row=""
      onPointerDown={editing ? onPress : undefined}
      style={offset ? { transform: `translateY(${offset}px)` } : undefined}
    >
      {/* What says the row can be carried, in the gutter edit mode opens on
          its left. The whole row carries, not only this. */}
      {editing && (
        <span className="reorder-grip" aria-hidden="true">
          <Icon id="grip" size={14} />
        </span>
      )}
      {/* The row is the button, the way an indicator row is. The remove control
          sits outside it: a click that means "not this one" must not also be a
          click that means "chart this one".

          Inert while editing. Charting a symbol closes the panel, so one
          mis-aimed click halfway through rearranging the list would throw you
          out of the thing you were doing. Inert rather than disabled: a
          disabled button cannot take focus, and the keyboard carries a row by
          focusing it. */}
      <button
        className="watch-go"
        onClick={editing ? undefined : onPick}
        onKeyDown={onKeyDown}
        aria-disabled={editing || undefined}
        aria-keyshortcuts={editing ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
      >
        {/* Left out rather than hidden. The row is a grid with a track per
            column, and a logo taken away with display:none leaves its track
            standing: twenty pixels still spent, now on nothing. */}
        {!narrow && <CoinIcon base={row.base} dex={dexOf(row.symbol)} cls="watch" />}
        <span className="watch-name">
          <span className="watch-base">
            {row.base}
            {/* The quote asset, only where it is not the one every other row
                shares. Two rows for the same coin on two contracts otherwise
                read identically, BTC over Bitcoin twice, with nothing saying
                which is which; showing it on all twenty rows would spend a
                label on every line to disambiguate one. */}
            {row.quote && row.quote !== 'USDC' && (
              <em className="watch-quote dim">{row.quote}</em>
            )}
          </span>
          <span className="watch-full dim">{row.name || (dexOf(row.symbol) ? row.base : row.symbol)}</span>
        </span>
        {/* Three columns, each its own width, so the decimal points line up
            down the panel rather than tracking the name beside them.

            Both change figures, because neither answers the other's question.
            The percentage says how this coin did against the nineteen under it;
            the quote-currency figure says what the same move did to a position.
            A list running from BTC at 77,000 to PEPE at 0.004 never answers
            both with one number. */}
        <span className={`watch-abs ${dir}`}>{signed(t?.change, dp)}</span>
        <span className={`watch-pct ${dir}`}>
          {pct == null ? '-' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`}
        </span>
        <span className="watch-px">{price(t?.last, dp)}</span>
      </button>
      {editing && (
        <button className="watch-x" data-no-carry="" onClick={onRemove} aria-label={`remove ${row.symbol}`}>
          <Icon id="trash" size={15} />
        </button>
      )}
    </div>
  )
}

// The 24h move in quote currency, signed.
//
// Formatted like the price above it rather than to a fixed two decimals: a coin
// trading at 0.00412 moved by 0.00008, and "+0.00" describes a coin that did
// nothing rather than one this column gave up on.
function signed(v, dp) {
  if (v == null || !isFinite(v)) return '-'
  return (v >= 0 ? '+' : '-') + price(Math.abs(v), dp)
}

// A price, at the precision the venue actually quotes it in.
//
// `dp` is the instrument's own tick decimals, out of exchangeInfo: XRPUSDT ticks
// in 0.0001, so it is read at four places and 1.4809 is a real price rather than
// a rounding of one. This used to be three significant figures wherever they
// fell, which is a fair rule for a list spanning 77,000 to 0.0000094 and a bad
// one for the eighty-odd symbols that trade between 1 and 100, every one of
// them was cut to two decimals, so XRP moving a full tick four times over showed
// as nothing at all.
//
// The fallback below is that old rule, and it is what a row is drawn with for
// the moment before the instrument list has loaded.
function price(v, dp) {
  if (v == null || !isFinite(v)) return '-'
  if (dp != null && dp >= 0) {
    // toLocaleString rather than toFixed: the thousands separators are what keep
    // 76,872.1 readable at a glance, and a fixed decimal count is what keeps the
    // points under each other down the column.
    return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
  }
  const abs = Math.abs(v)
  if (abs >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (abs >= 1) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (abs >= 0.01) return v.toFixed(4)
  if (abs === 0) return '0'
  // Below a cent, count the leading zeros and keep three figures after them.
  const lead = Math.max(0, -Math.floor(Math.log10(abs)) - 1)
  return v.toFixed(Math.min(10, lead + 3))
}

/**
 * The width the widget around `ref` is drawn at, kept up to date, or null
 * before it is first drawn or where the browser cannot watch it.
 */
function useDrawnWidth(ref) {
  const [w, setW] = useState(null)
  useLayoutEffect(() => {
    const frame = ref.current?.closest('.wf')
    if (!frame || typeof ResizeObserver === 'undefined') return undefined
    // Nothing drawn reads as not known, so a frame not laid out yet falls back
    // to the kept width rather than to the narrow rows.
    const check = () => {
      const px = Math.round(frame.getBoundingClientRect().width)
      setW(px > 0 ? px : null)
    }
    check()
    const watch = new ResizeObserver(check)
    watch.observe(frame)
    return () => watch.disconnect()
  }, [ref])
  return w
}

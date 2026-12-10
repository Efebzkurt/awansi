// The desk, on a phone.
//
// The desk is four parts read together: the chart, the ladder and ticket beside
// it, the ledger under both, and the watchlist at the edge. A phone cannot show
// four things at once and stay readable, so it shows one, and a bar along the
// bottom moves between them: Chart, Trade, Positions, Markets. That is the
// arrangement every exchange's own app has settled on, and the one a reader
// arrives already knowing.
//
// Nothing here owns the account. Every part is the desk's own component, handed
// the desk's own props by App; this file decides only which one is on screen and
// overrides what is about arrangement: one chart rather than a layout of them, a
// panel the width of the screen, no grips. In particular it never writes the
// layout, the column widths, the depth view or whether the watchlist is open:
// those are kept on the account for the desk, and a phone that changed them would
// rearrange somebody's desk from their pocket.
//
// Orders are still aimed on the chart. A long press there is the right click,
// see features/chart/engine/useTouchChart.js, and the Long and Short buttons at
// the bottom are the W and S keys: the first press draws the order with its
// target and stop at the live price, the lines are arranged on the chart, and
// the same bar, now Discard and Send, is what sends it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import DrawTools from '../chart/DrawTools.jsx'
import ChartTheme from '../chart/ChartTheme.jsx'
import { layoutById } from '../chart/LayoutPicker.jsx'
// The same parts the desk draws, fed from the market store. See live.jsx.
import {
  ActivePrice, LiveBlotter, LiveChartGrid, LiveFundingStats, LiveOrderBook, LiveTicket,
  LiveTradesTape, LiveWatchlist,
} from '../market/live.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'
import Tabs from '../../shared/ui/Tabs.jsx'
import { useStored } from '../../shared/lib/useStored.js'
import { fmt } from '../../shared/lib/format.js'

export const TABS = [
  { id: 'chart', label: 'Chart', icon: 'areaChart' },
  { id: 'trade', label: 'Trade', icon: 'trade' },
  // The desk's market widgets: the book and the ladder, the prints, and
  // funding and open interest. The Trade tab is the ticket alone.
  { id: 'market', label: 'Market', icon: 'bars' },
  // Positions, the orders resting and the history of both: what the account
  // holds and has done, which one word for positions alone undersold.
  { id: 'positions', label: 'Portfolio', icon: 'wallet' },
  { id: 'markets', label: 'Watchlist', icon: 'star' },
]

// What the Market tab shows of the charted market: the order book, the
// prints, or funding and open interest. One at a time, and the choice is
// App's, because the prints and funding are only asked of the daemon while
// their panel is the one showing. Kept on this device, like the tab. The
// order book is one widget, as on the desk, with its own switch between the
// book and the ladder.
export const PANELS = [
  { id: 'book', label: 'Order Book' },
  { id: 'trades', label: 'Trades' },
  { id: 'funding', label: 'Funding' },
]
export const PANEL_KEY = 'tb.phone.panel.v1'
export const readPanel = (s) => (PANELS.some((p) => p.id === s) ? s : 'book')
const TAB_KEY = 'tb.phone.tab.v1'
// Market or limit for the bar's Long and Short. Kept on this device only, like
// the tab: it is how this phone is being held, not a setting of the account.
const MODE_KEY = 'tb.phone.ordermode.v1'
// The book or the ladder in the order book. This phone's, like the tab: the
// desk keeps its own choice for its own book widget.
const DEPTH_KEY = 'tb.phone.depth.v1'
const readDepth = (s) => (s === 'dom' ? 'dom' : 'book')
const MODES = ['market', 'limit']
const SINGLE = layoutById('single')
const NOOP = () => {}

export default function PhoneDesk({
  hidden, chartProps, sideProps, blotterProps, watchProps, drawProps, themeProps, marketProps,
  staged, fireArmed, canTrade, priceDp,
}) {
  const [tab, setTab] = useStored(TAB_KEY, (s) => (TABS.some((t) => t.id === s) ? s : 'chart'))
  const [orderMode, setOrderMode] = useStored(MODE_KEY, (s) => (MODES.includes(s) ? s : 'market'))
  const [drawing, setDrawing] = useState(false)

  const { panes, active } = chartProps
  // The chart the desk's ticket points at, drawn on its own. Its slot is kept,
  // because a chart's indicators, colours and drawings are filed by slot, and
  // the phone has to read and write the same ones the desk does.
  const slot = Math.max(0, panes.findIndex((p) => p.id === active?.id))
  const chart = {
    ...chartProps,
    layout: SINGLE,
    layoutId: 'single',
    panes: active ? [active] : [],
    coloursFor: () => chartProps.coloursFor(slot),
    indicatorsFor: () => chartProps.indicatorsFor(slot),
    setPaneIndicators: (_i, next) => chartProps.setPaneIndicators(slot, next),
    turnIndicatorOff: (_i, key) => chartProps.turnIndicatorOff(slot, key),
    patchIndicator: (_i, key, patch) => chartProps.patchIndicator(slot, key, patch),
    drawingsOn: (sym, _i, kind) => chartProps.drawingsOn(sym, slot, kind),
    addDrawing: (sym, d, _i, kind) => chartProps.addDrawing(sym, d, slot, kind),
    removeDrawing: (sym, id, _i) => chartProps.removeDrawing(sym, id, slot),
    // The chart theme in the chart's own strip, left of Follow: the phone has
    // no chart widget tab to carry it. It opens as a sheet, see sheets.css.
    paneTools: <ChartTheme {...themeProps} count={1} side="below" btnClass="tf-theme" />,
  }

  const toChart = useCallback(() => setTab('chart'), [setTab])
  // Whether the Market tab is up, which is when App asks for its records.
  const onShown = marketProps?.onShown
  useEffect(() => { onShown?.(!hidden && tab === 'market') }, [onShown, hidden, tab])
  // The desk's Escape, which puts the arm down as well as the plan. Calling the
  // plan's discard alone would leave a sticky arm behind it, and the next tap
  // on the chart would be an order.
  const discard = useCallback(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  }, [])

  const planHere = staged && staged.symbol === chartProps.activeSymbol ? staged : null

  return (
    <main className="ph-desk" hidden={hidden} data-tab={tab}>
      <section className="ph-panel ph-chart" hidden={tab !== 'chart'}>
        <div className="stack ph-stack">
          <LiveChartGrid {...chart} />
        </div>
        <div className="ph-chart-tools">
          <button
            className={`ph-draw-toggle${drawing ? ' on' : ''}`}
            aria-pressed={drawing}
            onClick={() => setDrawing((v) => !v)}
          >
            <Icon id="pencil" size={15} />
            <span>Draw</span>
          </button>
          {drawing && <DrawTools {...drawProps} />}
        </div>
      </section>

      <section className="ph-panel ph-trade" hidden={tab !== 'trade'}>
        <aside className="side">
          <LiveTicket {...sideProps} />
        </aside>
      </section>

      <section className="ph-panel ph-market" hidden={tab !== 'market'}>
        <MarketPanel sideProps={sideProps} marketProps={marketProps} onPair={toChart} />
      </section>

      <section className="ph-panel ph-positions" hidden={tab !== 'positions'}>
        <LiveBlotter
          {...blotterProps}
          onFocusPosition={(p) => { blotterProps.onFocusPosition(p); toChart() }}
          // No hover on a phone, so nothing for a row to promote on the chart.
          onHoverOrder={NOOP}
        />
      </section>

      <section className="ph-panel ph-markets" hidden={tab !== 'markets'}>
        <LiveWatchlist
          {...watchProps}
          onPick={(s) => { watchProps.onPick(s); toChart() }}
          onClose={toChart}
        />
      </section>

      {/* The bar reads the live price itself, so a print re-renders the bar
          and not the rest of the phone. The Chart tab's alone: the Trade tab
          sends from its own ticket, and a second pair of buttons under it for
          the same order was one too many. */}
      {tab === 'chart' && (
        <ActivePrice venue={chartProps.account.venue} symbol={chartProps.activeSymbol} paneId={active?.id}>
          {(activePrice) => (
            <TradeBar
              plan={planHere}
              canTrade={canTrade}
              price={activePrice}
              priceDp={priceDp}
              mode={orderMode}
              onMode={setOrderMode}
              onSide={(side) => { fireArmed(side, orderMode); toChart() }}
              onSend={(plan) => fireArmed(
                plan.side, plan.mode, plan.mode === 'limit' ? plan.entry : activePrice,
              )}
              onDiscard={discard}
            />
          )}
        </ActivePrice>
      )}

      <nav className="ph-nav" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`ph-tab${tab === t.id ? ' on' : ''}`}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <Icon id={t.icon} size={20} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </main>
  )
}

/**
 * The Market tab: the charted market's order book, prints or funding, under
 * a row of tabs that picks one. Each is the desk's widget without its tab, the
 * row names it, with its pair on top: the chart's, which cannot be changed
 * here (App locks it), and which opens the chart when pressed. The order book
 * switches between the book and the ladder inside itself, as the desk's does,
 * with the choice kept on this phone; the desk's is its own and left alone.
 */
function MarketPanel({ sideProps, marketProps, onPair }) {
  const { panel = 'book', setPanel = NOOP, book = {}, tape = {}, funding = {} } = marketProps || {}
  const [depth, setDepth] = useStored(DEPTH_KEY, readDepth)
  return (
    <div className="ph-mkt">
      <Tabs className="ph-mkt-tabs" label="Market" value={panel} onChange={setPanel} options={PANELS} />
      {panel === 'book' && (
        <LiveOrderBook {...sideProps} {...book} onPair={onPair} depth={depth} setDepth={setDepth} frame={{ id: 'book', title: 'Order book' }} />
      )}
      {panel === 'trades' && <LiveTradesTape {...tape} onPair={onPair} frame={{ id: 'trades', title: 'Trades' }} />}
      {panel === 'funding' && <LiveFundingStats {...funding} onPair={onPair} frame={{ id: 'funding', title: 'Funding & open interest' }} />}
    </div>
  )
}

/**
 * The two ways in at the market, under a thumb.
 *
 * They are the W and S keys, not a market order each: the first press draws the
 * order at the live price with the target and stop the desk would propose, and
 * the bar turns into the confirmation for it, Discard and Send, in the same
 * place the thumb already is. The entry, target and stop are arranged on the
 * chart in between, and the bar shows the price the plan would go at.
 *
 * A plan drawn from the long-press menu, a limit, gets the same bar: there is
 * one place on a phone where an order is confirmed.
 *
 * Between the two buttons is the wheel between market and limit. In limit the
 * press draws the plan at the live price as well, but its entry stays where it
 * is drawn rather than following the price, and is dragged on the chart to
 * where the order should rest before it is sent. The live price itself is not
 * repeated here: the header and the chart's own tag already say it.
 */
export function TradeBar({
  plan, canTrade, price, priceDp, mode = 'market', onMode, onSide, onSend, onDiscard,
}) {
  if (plan) {
    const short = plan.side === 'short'
    const limit = plan.mode === 'limit'
    const at = limit ? plan.entry : price
    // Send where the side was pressed, Long's on the left and Short's on the
    // right, so the thumb that drew the plan is already on what sends it.
    // Discard takes the other end.
    const send = (
      <button className={`ph-tb-btn ${short ? 'short' : 'long'}`} onClick={() => onSend(plan)}>
        Send {short ? 'Short' : 'Long'}
      </button>
    )
    const discardBtn = <button className="ph-tb-btn discard" onClick={onDiscard}>Discard</button>
    return (
      <div className="ph-tradebar ph-tradebar-plan">
        {short ? discardBtn : send}
        <span className="ph-tb-px">
          <em>{limit ? 'LMT' : 'MKT'}</em>
          {isFinite(at) ? fmt(at, priceDp) : '-'}
        </span>
        {short ? send : discardBtn}
      </div>
    )
  }
  return (
    <div className={`ph-tradebar${canTrade ? '' : ' locked'}`}>
      <button className="ph-tb-btn long" onClick={() => onSide('long')}>Long</button>
      <ModeWheel mode={mode} onMode={onMode} />
      <button className="ph-tb-btn short" onClick={() => onSide('short')}>Short</button>
    </div>
  )
}

/** The choices on the wheel, in the order they come round. */
export const WHEEL = [
  { id: 'market', label: 'MKT' },
  { id: 'limit', label: 'LMT' },
]
// One row's height in pixels, the height of the Long and Short buttons. The CSS
// sizes the wheel to one row, so the chosen label fills the band.
export const WHEEL_ROW = 42
// How long the wheel has to stop moving before the row in the band is taken.
// A row passed through on the way to another is not a choice.
export const WHEEL_SETTLE_MS = 90
// How many times the choices are laid down the drum. Enough that no swipe
// reaches an end before the wheel settles and is brought back to the middle.
const LAPS = 30
const ROWS = Array.from({ length: LAPS * WHEEL.length }, (_, n) => WHEEL[n % WHEEL.length])
/** The row in the middle of the drum that shows choice k. */
export const wheelHome = (k) => Math.floor(LAPS / 2) * WHEEL.length + k

const rowUnder = (el) => Math.min(ROWS.length - 1, Math.max(0, Math.round(el.scrollTop / WHEEL_ROW)))

// Moves the drum without the smooth scroll the CSS gives it. Only ever to a row
// that looks the same as the one in the band, so nobody sees it happen.
function jump(el, row) {
  const was = el.style.scrollBehavior
  el.style.scrollBehavior = 'auto'
  el.scrollTop = row * WHEEL_ROW
  el.style.scrollBehavior = was
}

/**
 * MKT or LMT, on a wheel like the hours and minutes of a phone's clock.
 *
 * The wheel has no ends: the choices repeat down the drum, so it turns either
 * way for as long as a finger keeps going, and whichever row stops in the band
 * is the mode. Once it has stopped, the drum is moved back to the middle, onto a
 * row showing the same choice, which is what keeps it endless. The rows off the
 * band are faded and tilted away, which is what says the thing turns. A tap
 * turns it one row, for whoever has not thought to swipe.
 *
 * The scroll is the state while a finger is on it and the mode is the state
 * once it has settled; when the mode changes from outside, a tap or a stored
 * value, the wheel is turned to match.
 */
function ModeWheel({ mode, onMode }) {
  const track = useRef(null)
  const settle = useRef(0)
  const placed = useRef(false)
  // Read when the wheel settles, which is after the render that scheduled it.
  const modeNow = useRef(mode)
  modeNow.current = mode
  const at = Math.max(0, WHEEL.findIndex((r) => r.id === mode))
  // The row under the band right now, which runs ahead of the mode mid-swipe.
  const [live, setLive] = useState(() => wheelHome(at))

  useLayoutEffect(() => {
    const el = track.current
    if (!el) return
    if (!placed.current) {
      placed.current = true
      jump(el, wheelHome(at))
      setLive(wheelHome(at))
      return
    }
    const cur = rowUnder(el)
    if (cur % WHEEL.length === at) return
    // Changed from outside, a tap: turn on to the next row showing it, smoothly,
    // the way a finger would have.
    let next = cur + 1
    while (next % WHEEL.length !== at) next++
    el.scrollTop = next * WHEEL_ROW
    setLive(next)
  }, [at])
  useEffect(() => () => clearTimeout(settle.current), [])

  const onScroll = () => {
    const el = track.current
    if (!el) return
    const i = rowUnder(el)
    setLive(i)
    clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      const k = i % WHEEL.length
      if (WHEEL[k].id !== modeNow.current) onMode?.(WHEEL[k].id)
      if (i !== wheelHome(k)) {
        jump(el, wheelHome(k))
        setLive(wheelHome(k))
      }
    }, WHEEL_SETTLE_MS)
  }

  return (
    <div className="ph-wheel" data-mode={mode}>
      <div className="ph-wheel-band" aria-hidden="true" />
      <div
        ref={track}
        className="ph-wheel-track"
        role="listbox"
        aria-label="Order type"
        onScroll={onScroll}
      >
        {ROWS.map((r, i) => {
          const off = live - i
          return (
            <div
              key={i}
              role="option"
              aria-selected={i === live}
              className={`ph-wheel-row${i === live ? ' on' : ''}`}
              // Tilted away from the band by how far off it the row is, the way
              // a drum's rows lean as they turn out of view.
              style={Math.abs(off) <= 2 ? { transform: `rotateX(${off * 42}deg)` } : undefined}
              onClick={() => onMode?.(WHEEL[(at + 1) % WHEEL.length].id)}
            >
              {r.label}
            </div>
          )
        })}
      </div>
    </div>
  )
}

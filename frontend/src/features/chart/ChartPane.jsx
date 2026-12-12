import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Toggle from '../../shared/ui/Toggle.jsx'
import Picker from '../../shared/ui/Picker.jsx'
import Chart from './Chart.jsx'
import SymbolPicker from '../market/SymbolPicker.jsx'
import Indicators from './Indicators.jsx'
import { fmt } from '../../shared/lib/format.js'
import { baseOf, quoteOf, settleOf, shownSymbol } from '../../shared/lib/symbol.js'
import { lastClose, barTime } from '../market/series.ts'
import { useFundingHistory } from '../market/funding.js'
import { chartVars, fullPalette } from './lib/theme.js'
import { anyBand } from './lib/vwap.js'
import { Icon } from '../../shared/ui/Icons.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import { useClickOutside, useEscape } from '../../shared/lib/dismiss.js'
import { useColumnWidth } from '../../shared/lib/colwidth.js'
import { OPEN_BARS, PRICE_W, PRICE_W_MIN } from './engine/layout.js'
import { holdView } from './engine/view.js'
import { rangeOptions } from './lib/rangespan.js'
import { useIsPhone } from '../../shared/lib/phone.js'

// The bar-size select's two lists, by the `group` their rows carry.
const TF_GROUPS = { time: 'Time', range: 'Range' }
// Each with what it stands for, shown on hover: 1m is "1 minute".
const TF_NAMES = {
  '1m': '1 minute', '5m': '5 minutes', '15m': '15 minutes',
  '1h': '1 hour', '4h': '4 hours', '1d': '1 day',
}
const TIMEFRAMES = Object.entries(TF_NAMES)
  .map(([t, name]) => ({ value: t, label: t, button: `Time - ${t}`, group: 'time', tip: `${t} - ${name}` }))

// A market's name with the usual suffix taken off, for a pane too narrow for
// the whole thing. See the title button for why only the usual one. Usual for
// the exchange: USDT on most, USDC on Hyperliquid, which lists nothing else.
const shortName = (symbol, venue) =>
  (quoteOf(symbol) === settleOf(venue) ? baseOf(symbol) : shownSymbol(symbol))

// How many bars a pane shows on arrival. See layout.js.
const INITIAL_BARS = OPEN_BARS

// How few bars a filling range chart will zoom in to.
//
// A range chart opens with nothing and grows, so for its first minute or two it
// has a handful of bars against a viewport built for a couple of hundred. Left
// at full width those bars are three pixels each: present, correct, and
// unreadable. The window narrows to what exists and widens back out as the
// series fills, so the chart is legible the whole way rather than only once it
// is full.
//
// Forty rather than the exact count, because a window sized to precisely the
// bars that exist would re-zoom on every new bar and the chart would breathe.
const MIN_RANGE_BARS = 40

// One chart and everything that belongs to it: its symbol, its timeframe, and
// its own view of the price scale.
//
// The view state lives here rather than in the parent because it is the one
// thing that is genuinely per-pane, panning one chart must not move the
// others, and hoisting it would mean four copies of the same state in a parent
// that has no use for any of them.
// Time to the next funding charge, as h m or m s in the last hour.
//
// Duplicated deliberately from the blotter's own countdown rather than shared:
// they are two readouts of the same fact in different registers, one beside a
// price at 11px and one in a column of figures, and a shared helper would be a
// single place that has to be right for both. Six lines is cheaper than that
// coupling.
function fundingIn(ms, now) {
  const s = Math.round((ms - now) / 1000)
  if (!isFinite(s) || s <= 0) return 'due'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  // Seconds all the way up. They are noise seven hours out and they are the
  // only part anybody reads in the last minute, and a clock that changes what
  // it shows partway through is a clock somebody has to re-read. The digits are
  // tabular, so nothing shifts as they run.
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${sec}s`
  return `${m}m ${sec}s`
}

// Whether the pane header is showing less than the whole contract name.
//
// Two ways to be cut: the short name standing in for the long one in a narrow
// pane, or whichever is showing running into its ellipsis. Measured on the
// pointer's arrival rather than kept current, because a hover is the only time
// the answer is wanted. An uncut name opens nothing, since the opened name
// would only cover the button with the same word.
export function nameIsCut(title, symbol) {
  const shown = [...(title?.querySelectorAll('.title-btn .sym') || [])]
    .find((s) => getComputedStyle(s).display !== 'none')
  if (!shown) return false
  return shown.textContent !== symbol || shown.scrollWidth > shown.clientWidth
}

export default function ChartPane(
{ positionQty = 0, quoteAsset = 'USDC', lossRoom = null,
  pane, series, quote, status, funding, change, session, venue, position,
  onLoadOlder,
  resting, highlightID,
  onActivate, onHover, theming = false, onChangeSymbol, onChangeTf, onClose, onDiscardPosition, onDropLevel,
  // The press on this chart's bar that may carry it onto another's, and
  // whether it is the one being carried or the one it would land on. See
  // usePaneSwap.
  onCarry = null, carried = false, dropHere = false,
  onCommitEntry, onCancelOrder, onFlatten, onCommitLevel,
  onAddLevels, onSendLevels, onDiscardLevels, onSendLevelAt,
  onResize, onNotice,
  arm, onFire, draw, themeKey, palette, indicators, onIndicators, onIndicatorOff,
  onIndicatorPatch, hiddenLevels, onHiddenLevels,
  watchlist,
  // Whether this account may change what is drawn on the chart, and what to say
  // when it may not. The same pair the drawing rail takes for the palette, and
  // behind the same gate for the same reason: the set is kept per pane on the
  // account, so it follows somebody between machines.
  canIndicate = true, onIndicatorsLocked,
  // For the blog's figures, which are this pane drawn from saved candles: how
  // many bars it opens on, the price range it opens on, null to fit the
  // candles as usual, and a hook to draw on the canvas after the chart
  // has. The terminal leaves all three alone. See src/figures.
  initialBars = INITIAL_BARS, initialPriceView = null, onPaint,
  // More buttons for the strip, drawn before Follow. See ChartGrid's paneTools.
  tools = null,
  // Whether this chart is alone on a full screen chart widget, and how it
  // asks to be, or gives the screen back to the layout. Null outside full
  // screen and with one chart. See features/chart/lib/solo.js.
  solo = false, onSolo = null,
}) {
  // How wide the chart's price axis is, dragged in by its left edge. Narrower
  // only, the default is the ceiling, see PRICE_W. The same hook the ladder and
  // the watchlist are resized by, with no key: nothing is saved, every load
  // starts from the default, and a narrower axis is set again when it is
  // wanted. Held here rather than in Chart so it lasts as long as the pane,
  // since the chart itself is swapped out while a new symbol loads.
  const [priceW, onAxisGrip, onAxisReset] = useColumnWidth({
    min: PRICE_W_MIN, max: PRICE_W, initial: PRICE_W,
  })
  const [view, setView] = useState({ start: 0, count: initialBars })
  const [priceView, setPriceView] = useState(initialPriceView)
  const [follow, setFollow] = useState(true)
  const [picking, setPicking] = useState(false)
  // Whether the name opens out to its full width under the pointer. Only when
  // the header is showing a cut one, see nameIsCut.
  const [nameOpen, setNameOpen] = useState(false)
  // Pane-local in both senses: the dialog belongs to this pane, and so do the
  // settings it edits, the chart under it is the only one they change.
  const [showInd, setShowInd] = useState(false)

  // Signing out with the dialog open takes the dialog with it.
  useEffect(() => {
    if (!canIndicate) setShowInd(false)
  }, [canIndicate])

  // The header speaks in the rail's tooltip rather than the browser's: same
  // shades, same timing, and it does not hand the terminal's vocabulary to the
  // operating system to set in its own colours.
  const [tip, tipFor] = useTips()
  const pickRef = useRef(null)

  // How much room this pane's head has, measured rather than read off the
  // layout.
  //
  // The layout knows how many panes there are and not how wide the window is,
  // and those are different questions: one chart on a laptop is narrower than
  // three on a desk. A quad layout on a wide monitor should keep the labels
  // that a single chart in a small window cannot fit, so the pane asks its own
  // element.
  // Whether the funding explainer is open. Per pane, because a quad layout is
  // four markets and the question is asked about one of them.
  const [explain, setExplain] = useState(false)
  const [explainAt, setExplainAt] = useState(null)
  const openExplain = () => {
    const r = headRef.current?.getBoundingClientRect()
    if (r) {
      // Under the head, and pulled back inside the window on the right: a pane
      // at the edge of a quad layout would otherwise hang the note off screen.
      setExplainAt({
        top: r.bottom + 6,
        left: Math.min(r.left + 120, window.innerWidth - 380),
      })
    }
    setExplain((v) => !v)
  }
  const headRef = useRef(null)
  const [headW, setHeadW] = useState(0)
  useEffect(() => {
    const el = headRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setHeadW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Whether there is room for anything besides the market and its price.
  //
  // All or nothing rather than a squeezed version. A pane in a quad layout has
  // the symbol, the price and eight timeframe buttons to fit already, and a
  // funding rate crushed in beside them is a figure nobody can read next to
  // controls nobody can hit. The threshold is above the width of a split pane
  // and below a single chart's, so the readout is there on one chart, gone on
  // three or four, and back the moment one of them is fullscreened, which is
  // the same question asked with a different number.
  // A phone has no room either, but the head wraps there and gives these a
  // line of their own under the market, see styles/phone/chart.css.
  const phone = useIsPhone()
  const roomy = headW >= 820 || phone

  // The clock the funding countdown reads. A minute's resolution would be
  // enough for most of the cycle and wrong for the part anybody watches, so it
  // ticks per second, and only while this pane has a charge to count to.
  const [now, setNow] = useState(() => Date.now())
  useEscape(() => setExplain(false), explain)

  useEffect(() => {
    if (!funding?.next_ms) return undefined
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [funding?.next_ms])

  const seriesKey = series?.key

  // The venue's settled funding, only while the pane is drawing it.
  const fundingHistory = useFundingHistory({
    venue,
    symbol: pane.symbol,
    fromMS: series?.n ? barTime(series, 0) : NaN,
    on: !!indicators?.fund?.on,
  })
  const lastKey = useRef(null)
  // Whether the window is still the one this pane chose, rather than one the
  // user set. It decides whether a range chart's window may grow with the
  // series: growing under somebody who has zoomed to look at something would
  // be the chart arguing with them.
  const autoWindow = useRef(true)

  // A new symbol or timeframe is a different series, so the view has to be
  // re-anchored to its end. Reusing the old bar indices would leave the chart
  // pointing at bar 900 of a series that has 400.
  useEffect(() => {
    if (!series || seriesKey === lastKey.current) return
    lastKey.current = seriesKey
    autoWindow.current = true
    // A different market is a different clock: its t0 is unrelated to the last
    // one's, and without this the shift above would read the change as a page
    // of history and move the view by however far apart the two markets' first
    // bars happen to be.
    lastT0.current = series.t0
    const count = series.times
      ? Math.max(MIN_RANGE_BARS, Math.min(initialBars, series.n))
      : initialBars
    setView({
      start: series.times
        ? series.n - count * 0.88
        : Math.max(0, series.n - count),
      count,
    })
    setPriceView(initialPriceView)
    setFollow(true)
  }, [series, seriesKey, initialBars, initialPriceView])

  /**
   * Hold the view still when the front of the series moves.
   *
   * The chart addresses bars by index, so a page of older candles moves every
   * index in the series, including the one the viewport starts at. Left
   * alone, the chart would jump a screen and a half sideways the moment a page
   * landed, which is the opposite of what the pan that asked for it wanted.
   *
   * A refetch moves it the other way, and that one used to go uncorrected: a
   * pane repaired after a reconnect kept the indices of the longer series it
   * had before, looked past the end of the new one, and sat black under a live
   * price until a wheel clamped it back. See holdView for both.
   *
   * Measured from t0 rather than passed in, so it is right no matter what
   * moved the front of the series. A layout effect because it has to be in the
   * same frame the new series is painted in: doing it after would be one drawn
   * frame of the jump.
   */
  const lastT0 = useRef(null)
  useLayoutEffect(() => {
    if (!series?.step) return
    const was = lastT0.current
    lastT0.current = series.t0
    if (was == null || series.t0 === was) return
    setView((v) => holdView(v, was, series))
  }, [series])

  useEffect(() => {
    if (!follow || !series) return
    setView((v) => {
      // A range series narrows its window while it is still short, and widens
      // it again as the series fills. Only while following: touching the view
      // turns follow off, and after that the zoom is the user's.
      //
      // Widening has to be measured against the full width rather than against
      // the window it currently has. `min(v.count, n)` can only ever shrink,
      // so a pane that opened on an empty range series, which is every one of
      // them, since the history arrives on the snapshot a moment later, held
      // the forty-bar window it was anchored at while a thousand bars sat
      // behind it, and the series key it would have re-anchored on never
      // changed because it is the same series.
      const count = series.times
        ? (autoWindow.current
          ? Math.max(MIN_RANGE_BARS, Math.min(initialBars, series.n))
          : Math.max(MIN_RANGE_BARS, Math.min(v.count, series.n)))
        : v.count
      // Where the newest bar sits: 88% across, leaving a margin of empty space
      // in front of the live edge to draw into.
      //
      // The clamp to zero is for a timed chart, whose history arrives in one
      // page: there is nothing before its first candle, so a viewport starting
      // left of bar zero would show blank where the venue has no more to give.
      //
      // A range chart is the opposite case. It starts with nothing and fills
      // from the socket, so for its first few minutes `n` is far smaller than
      // the viewport, and clamped to zero that put every bar it had in the
      // leftmost slots with the rest of the pane empty, which reads as a chart
      // that is not working. Unclamped, the newest bar sits where it always
      // sits and the series grows leftwards into the space behind it.
      const start = series.times
        ? series.n - count * 0.88
        : Math.max(0, series.n - count * 0.88)
      return start === v.start && count === v.count ? v : { ...v, start, count }
    })
  }, [series, follow, initialBars])

  useClickOutside(pickRef, () => setPicking(false), picking)

  const onView = useCallback((next) => {
    setView(next)
    autoWindow.current = false
    // Taking hold of the view means you want to look at something, which is
    // incompatible with the chart moving under you.
    setFollow(false)
  }, [])

  // The price on the axis is the price that last traded.
  //
  // It was the book's mid, and the candle beside it is built from trades, so the
  // two were different series being read as one. Two things came out of that,
  // both of which look like the chart is broken:
  //
  //   * The number moved when nothing had traded. A quote changes every time
  //     somebody edits an order, so the axis ticked continuously while the
  //     candle, correctly, stood still. The candle was not stuck. It was
  //     being compared against a number that measures something else.
  //   * The number could sit outside the candle. A mid is halfway across the
  //     spread and no trade happens there, so it can float above a bar's high
  //     with the bar unable to reach it. Aiming an entry off that marker means
  //     aiming at a price the market has not printed.
  //
  // The forming bar's close is the last print, so taking it makes the axis and
  // the candle the same series by construction: the tag cannot leave the bar,
  // and it goes quiet exactly when the market does. That silence is information,
  // on a thin symbol, a price that stops moving is the truth.
  //
  // The mid stays as the fallback for the moment before history has loaded,
  // when there is no bar to read a print from.
  const traded = series ? lastClose(series) : NaN
  const price = isFinite(traded)
    ? traded
    : (quote?.bid && quote?.ask ? (quote.bid + quote.ask) / 2 : NaN)

  const live = useMemo(() => ({
    status: status?.stale ? 'stale' : status?.connected ? 'live' : 'connecting',
    snap: { price },
  }), [status, price])

  const dp = pane.priceDp ?? 1

  // This pane's ground and the shades lifted off it, as variables on the pane
  // itself. The canvas paints its own colours; everything around it, the head,
  // the axis gutter, the hairlines, is DOM, and `.grid` resolves the chart
  // variables once for the whole window, so a pane in its own palette has to
  // restate them here or it would keep the window's.
  // The bar-size select's rows: the clock, then the range spans this market's
  // price and tick give.
  const tfOptions = useMemo(
    () => [...TIMEFRAMES, ...rangeOptions(pane.tf, price, pane.tickSize)],
    [pane.tf, price, pane.tickSize],
  )

  const skin = useMemo(() => {
    if (!palette) return undefined
    // Under both names: the chart's, for what restates them further in, and
    // the plain ones `.grid` resolved for the window's palette.
    const vars = {}
    for (const [k, v] of Object.entries(chartVars(fullPalette(palette)))) {
      vars[`--${k}`] = v
      vars[`--${k.slice('chart-'.length)}`] = v
    }
    return vars
  }, [palette])

  return (
    <section
      className={`pane${theming ? ' theming' : ''}${solo ? ' solo' : ''}${carried ? ' carried' : ''}${dropHere ? ' drop-here' : ''}`}
      data-symbol={pane.symbol}
      style={skin}
      onMouseDown={onActivate}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
    >
      <div
        className={`pane-head${onCarry ? ' can-carry' : ''}`}
        ref={headRef}
        data-pane-head={pane.id}
        onPointerDown={onCarry || undefined}
      >
        <div
          className="pane-title"
          ref={pickRef}
          onMouseEnter={(e) => setNameOpen(nameIsCut(e.currentTarget, shownSymbol(pane.symbol)))}
          onMouseLeave={() => setNameOpen(false)}
        >
          <button
            className="title-btn"
            aria-label={`${shownSymbol(pane.symbol)}, change market`}
            onClick={() => { setNameOpen(false); setPicking((p) => !p) }}
          >
            {/* The whole contract, and a short name for when there is no room
                for the whole contract. Both are rendered and the header picks
                one by its width, see .sym-base in styles.css. A four-pane
                layout on a name like 1000000MOGUSDT has about eighty pixels for
                this, which is "1000..." spelled out in full and nothing else;
                dropping the quote asset spends those pixels on the half of the
                name that identifies the market.
                Only the USDT suffix comes off, and that is what changed. It
                used to be every suffix, on the argument that the dropped part
                is the same on every pane, and that stopped being true the day
                USDC contracts were listed: two narrow panes on BTCUSDT and
                BTCUSDC both read BTC while trading different markets. So the
                common suffix goes and an uncommon one stays, which costs four
                characters on the panes that need them. */}
            {/* An xyz market the same way, TSLAUSDC and TSLA, with the
                wire's XYZ: prefix off. */}
            <span className="sym">{shownSymbol(pane.symbol)}</span>
            <span className="sym sym-base">{shortName(pane.symbol, venue)}</span>
            {/* The symbol alone. Not the exchange, which the header's switch
                already says once for every pane, and not "Perp", which was on
                every pane of a terminal that lists nothing else: a word that
                never told two markets apart, spending the pixels a narrow pane
                needs for the name. */}
          </button>
          {/* The whole name on hover, because a narrow pane shows a cut one.
              Opened out in place, over the price, rather than in a tip under
              it: the eye is already on the name, and a tip arrives late and
              somewhere else. Drawn over the header rather than widening the
              button, so nothing beside it moves. The pointer passes through
              it, so a press still lands on the button and opens the picker. */}
          {nameOpen && !picking && (
            <span className="title-full" aria-hidden="true">
              {shownSymbol(pane.symbol)}
            </span>
          )}
          {picking && (
            <SymbolPicker
              value={pane.symbol}
              venue={venue}
              watchlist={watchlist}
              full={phone}
              onPick={(s) => { setPicking(false); onChangeSymbol(s) }}
              onClose={() => setPicking(false)}
            />
          )}
        </div>

        <span className={`pane-px ${quote ? '' : 'dim'}`}>{fmt(price, dp)}</span>

        {/* What this perpetual costs to hold, beside its price.
            The price says what the market is; this says what standing in it
            costs every few hours, which is the fact a perp has and a spot pair
            does not. Positive is longs paying shorts, which is the convention
            all three venues use and the reason the sign is shown rather than
            the words: the sign is what the reader is already used to.

            Next to the price rather than in the corner, because it is read in
            the same glance, and only when the venue has said, since a funding
            readout of nothing is worse than none. */}
        {roomy && funding && (funding.rate !== 0 || funding.next_ms > 0) && (
          <button
            type="button"
            className="pane-facts"
            aria-expanded={explain}
            aria-label="What funding is"
            onClick={openExplain}
          >
            {/* Labelled figures rather than a line of prose. Each is a
                different question, how far the market has come today, what
                holding it costs and when that is charged, and they were
                reading as one string of digits.

                The day's move where the exchange's name used to be. With one
                exchange the name said the same word on every pane; the move is
                the thing a trader looks for next to a price. Written the way
                the watchlist writes it, so the two never disagree. */}
            {Number.isFinite(change) && (
              <span className="pane-fact">
                <em className="pane-fact-t">24h Change</em>
                <em className="pane-fact-v">
                  <b className={change >= 0 ? 'up' : 'down'}>
                    {change >= 0 ? '+' : ''}{change.toFixed(2)}%
                  </b>
                </em>
              </span>
            )}
            {/* One column, two facts, the same separator in the heading as in
                the figures under it. They are read together, a rate means one
                thing an hour out and another with forty seconds left, and two
                columns put a gap between halves of one sentence. */}
            <span className="pane-fact">
              <em className="pane-fact-t">
                {/* The interval, where the venue states one other than the usual
                    eight hours. Hyperliquid charges every hour, and its rate
                    beside an eight-hour one reads eight times cheaper without
                    it. */}
                Funding rate{funding.interval_h > 0 && funding.interval_h !== 8 ? ` (${funding.interval_h}h)` : ''}
                {funding.next_ms > 0 ? ' / Countdown' : ''}
              </em>
              <em className="pane-fact-v">
                {/* White, as on the positions row and the funding widget: a
                    positive rate is a cost to longs and an income to shorts,
                    so green would be good news to only one of them. */}
                <b>
                  {funding.rate >= 0 ? '+' : ''}{fmt(funding.rate * 100, 4)}%
                </b>
                {funding.next_ms > 0 && (
                  <>
                    <i className="pane-fact-sep">/</i>
                    <i>{fundingIn(funding.next_ms, now)}</i>
                  </>
                )}
              </em>
            </span>
          </button>
        )}

        {/* What funding is, for the reader who has not met it.
            A perpetual with no expiry needs something holding it to spot, and
            this is it, which is not obvious from a percentage sitting next to
            a price. Opened by pressing the readout rather than shown on hover:
            it is four lines, and four lines that appear when the pointer passes
            over them is a panel that flinches. */}
        {explain && funding && (
          <>
            <div className="pane-explain-back" onMouseDown={() => setExplain(false)} />
            {/* Fixed to the window rather than hung off the head.
                The head declares container-type for the width measurement above,
                which makes it a containing block and a stacking context, so a
                note positioned inside it was drawn under the canvas, on a layer
                the chart owns. Measuring the head once on open and placing the
                note against the viewport puts it over everything, and it does
                not move while it is open because nothing it is anchored to
                does. */}
            <div
              className="pane-explain"
              role="dialog"
              aria-label="About funding"
              style={explainAt}
            >
              <h3>Funding</h3>
              <p>
                A perpetual never expires, so the two sides pay each other to hold its
                price near spot. The exchange moves the fee between them and keeps
                none of it.
              </p>
              <ul>
                <li><b className="up">Positive rate</b>: longs pay shorts.</li>
                <li><b className="down">Negative rate</b>: shorts pay longs.</li>
              </ul>
              <p className="pane-explain-sum">fee = position value {'\u00D7'} rate</p>
              <p>
                Only a position open at the funding time is charged. Close before the
                countdown runs out and you pay nothing; open just after one and the
                next charge is a full interval away.
              </p>
            </div>
          </>
        )}

        <div className="pane-tfs">
          {/* Beside the timeframes rather than out on the drawing rail. Both of these
              are "what is this chart showing", the rail is for things you put on it
              by hand, and an indicator is not drawn by hand.

              The same button either way: lit, and named for what it does rather than
              for what the account is missing. With no account, the click opens
              the gate instead of the catalogue, which is where that sentence belongs,
             a greyed button with a notice hanging off it asks to be understood
              before anyone has asked it for anything. */}
          <Toggle
            on={showInd}
            className="tf-ind"
            onClick={() => (canIndicate ? setShowInd(true) : onIndicatorsLocked?.())}
            label="Indicators"
          >
            {/* The icon and the word, so the button says what it opens
                without a hover, which a phone does not have. */}
            <Icon id="ind" size={15} stroke={2} />
            <span className="tf-ind-t">Indicators</span>
          </Toggle>
          {/* How this market is cut into bars, in one select: six lengths
              of time, a rule, then lengths of price. They answer the same
              question, so they are one list with one value. See rangeOptions. */}
          <Picker
            className="sel-btn tf-pick"
            align="right"
            label="Bar size"
            value={pane.tf}
            onChange={onChangeTf}
            options={tfOptions}
            groupLabels={TF_GROUPS}
            tipFor={(text, key, place = 'below') => tipFor(text, key, place)}
          />
          {tools}
          <Toggle
            on={follow}
            className="tf-follow"
            onClick={() => setFollow((f) => !f)}
            label="Follow the live edge"
            tip="Follow the live edge"
            tipFor={(text) => tipFor(text, null, 'below')}
          >
            <Icon id="follow" size={15} stroke={2} />
          </Toggle>

          {/* Acts on the pane rather than on what it is showing, so it sits apart
              from the run of timeframes. Full screen for the whole layout is on
              the chart widget's tab; this one is only there once that is on,
              and gives one chart of the layout the screen. */}
          {onSolo && (
            <Toggle
              on={solo}
              className="tf-full"
              onClick={onSolo}
              label={solo ? 'Back to every chart' : 'This chart full screen'}
              tip={solo ? 'Back to every chart' : 'Full screen'}
              tipFor={(text) => tipFor(text, null, 'below')}
            >
              <Icon id={solo ? 'unfull' : 'full'} size={14} />
            </Toggle>
          )}

          {onClose && (
            <Toggle
              toggle={false}
              className="tf-close"
              onClick={onClose}
              label="Close this chart"
              tip="Close this chart"
              tipFor={(text) => tipFor(text, null, 'below')}
            >
              &times;
            </Toggle>
          )}
        </div>
      </div>

      {showInd && (
        <Indicators
          value={indicators}
          onChange={onIndicators}
          onClose={() => setShowInd(false)}
          onArm={draw?.onTool}
          /* The anchored VWAPs on this chart, which is what lights that row. */
          anchored={(draw?.list || []).filter((d) => d.tool === 'avwap').length}
          onClearAnchored={() => {
            for (const d of draw?.list || []) if (d.tool === 'avwap') draw.onRemove(d.id)
          }}
        />
      )}

      <div className="pane-body">
        {/* A series with no bars in it is not a chart yet.

            This asked only whether the series object existed, which is the right
            question for a symbol or a timeframe change: the old one is dropped
            and nothing stands in for it until the fetch lands. It is the wrong
            question for a range chart. Changing the span from 40 to 100 is a
            different market as far as the daemon is concerned, and there is
            nothing to fetch, no venue publishes range candles, so the pane is
            handed an empty series and filled from the snapshot the new
            subscription triggers. The object was there the whole time, so this
            went on rendering a chart of nothing: a black pane, for as long as
            the round trip took, on the one change where the wait is longest. */}
        {series && series.n > 0 ? (
          <Chart
            bars={series}
            view={view}
            setView={onView}
            priceView={priceView}
            setPriceView={setPriceView}
            live={live}
            /* Honours the switch on every pane, small ones included. It used to be
               on for the big pane and off for the rest, which was the only answer
               available when there was nothing to set. */
            showVwap={!!indicators?.vwap?.on}
            vwapBands={anyBand(indicators?.vwap)}
            vwapColour={indicators?.vwap?.colour}
            position={position}
            resting={resting}
            highlightID={highlightID}
            positionQty={positionQty}
            quoteAsset={quoteAsset}
            lossRoom={lossRoom}
            onDiscardPosition={onDiscardPosition}
            onDropLevel={onDropLevel}
            onCommitEntry={onCommitEntry}
            onCancelOrder={onCancelOrder}
        onFlatten={onFlatten}
            onCommitLevel={onCommitLevel}
            onAddLevels={onAddLevels}
            onSendLevels={onSendLevels}
            onDiscardLevels={onDiscardLevels}
            onSendLevelAt={onSendLevelAt}
          onResize={onResize}
          onNotice={onNotice}
          qtyStep={pane.stepSize ?? 0}
            arm={arm}
            onFire={onFire}
            priceDp={dp}
            /* Asked for when the pan gets near the left edge of what is
               loaded. The pane owns neither the fetching nor the series, so it
               only passes the request along. */
            onLoadOlder={onLoadOlder}
            /* The venue's session levels, all of them. Which ones are drawn
               is the indicators' business, read in chart/lib/levels.js. */
            session={session}
            fundingHistory={fundingHistory}
            themeKey={themeKey}
            palette={palette}
            indicators={indicators}
            onIndicatorOff={onIndicatorOff}
            onIndicatorPatch={onIndicatorPatch}
            hiddenLevels={hiddenLevels}
            onHiddenLevels={onHiddenLevels}
            trades={[]}
            /* The drawing rail is one control for the whole window, so every pane
               is handed the same tool and the same switches. What differs is the
               list: drawings belong to a symbol, and this pane gets its own. */
            tool={draw?.tool}
            drawStyle={draw?.style}
            magnet={draw?.magnet}
            showDrawings={draw?.visible}
            drawings={draw?.list}
            onAddDrawing={draw?.onAdd}
            onUpdateDrawing={draw?.onUpdate}
            onRemoveDrawing={draw?.onRemove}
            onRestyled={draw?.onRestyled}
            onToolDone={draw?.onDone}
            active={!!draw?.active}
            onCopyDrawing={draw?.onCopy}
            copiedDrawing={draw?.copied}
            priceW={priceW}
            onAxisGrip={onAxisGrip}
            onAxisReset={onAxisReset}
            onPaint={onPaint}
          />
        ) : (
          // No shape to imitate: a chart is a picture of numbers that have not
          // arrived. A ring in the middle of the pane it will fill.
          <div className="pane-wait" role="status" aria-label={`loading ${pane.symbol} ${pane.tf}`}>
            <span className="spin" />
          </div>
        )}
      </div>

      <Tip tip={tip} />
    </section>
  )
}

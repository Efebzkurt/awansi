import { useEffect, useLayoutEffect, useRef, useCallback, useState, useMemo } from 'react'
import { T, withPalette } from './lib/theme'
import { sessionVwap } from './lib/vwap'
import { barTime } from '../market/series.ts'
import { crossAt, edgeAt, pick, LEG_STEP } from './lib/drawings'
import { computeIndicators, OSCILLATORS } from './engine/computeIndicators.js'
import { paintChart } from './engine/paint.js'
import { useChartPointer } from './engine/useChartPointer.js'
import { useCanvasSize } from './engine/useCanvasSize.js'
import { useScales } from './engine/useScales.js'
import { useChartMap } from './engine/useChartMap.js'
import { useHitTests } from './engine/useHitTests.js'
import { useLevelSizing } from './engine/useLevelSizing.js'
import { useChartKeys } from './engine/useChartKeys.js'
import { useTouchChart } from './engine/useTouchChart.js'
import { useIsPhone } from '../../shared/lib/phone.js'
import { scalePills, wantsStrip } from './engine/scalePills.js'
import { closesIn } from './engine/clock.js'
import { typingInAField } from '../ticket/hotkeys'
import { Icon } from '../../shared/ui/Icons.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import ChartMenu from './overlays/ChartMenu.jsx'
import EntryStrip, { entryBoxEnd } from './overlays/EntryStrip.jsx'
import Ohlc from './overlays/Ohlc.jsx'
import LevelButtons from './overlays/LevelButtons.jsx'
import LevelHints from './overlays/LevelHints.jsx'
import LevelItems from './overlays/LevelItems.jsx'
import LineSettings from './LineSettings.jsx'
import ResizeAsk from '../ticket/ResizeAsk.jsx'
import RiskEdit from '../ticket/RiskEdit.jsx'
import { clamp, nearestOHLC, priceDecimals } from './engine/geometry.js'
import {
  CANVAS_FONT, PRICE_W, PD_W, TIME_H, PAD, SUB_GAP, PLOT_H_MIN, subHeights,
} from './engine/layout.js'
import { clampView as clampViewTo } from './engine/view.js'
import { backingSize } from './engine/backing.js'
import { aimingLost, showsGear, entryCrossSaid } from '../ticket/levels.js'
import { levelRows } from './lib/levels.js'

// Candles on a canvas, with the interaction model people already have in their
// fingers from TradingView.
//
// Three coordinate rules the whole file rests on:
//
// * **x is bar index, not time.** Candles are evenly spaced whatever the clock says,
//   so a gap in the data does not leave a hole. `view.start` is fractional so panning
//   is smooth rather than snapping bar to bar, and it is allowed to run past the end
//   of the series, that empty space on the right is deliberate, it is where the
//   next candles will appear.
// * **y is price**, from `priceView` when the user has scaled it and from the visible
//   slice when they have not. A chart that silently rescales while you drag is
//   unreadable, so any manual scale pins it until it is reset.
// * The **axes are drag targets**, not decoration. Vertical drag on the right strip
//   stretches price, horizontal drag on the bottom strip stretches time, and a
//   double-click on either resets it. Dragging the body itself pans both ways, and
//   panning vertically is what takes the price scale out of auto-fit. That is the
//   part that makes a chart feel like a chart rather than a picture of one.

export default function Chart({ bars, view, setView, priceView, setPriceView, live, arm, onFire, priceDp = 1,
                                showVwap, vwapBands = true, vwapColour,
                                session, fundingHistory,
                                position, onDiscardPosition, onDropLevel,
                                onCommitEntry, onCancelOrder, onFlatten,
                                onAddLevels, onSendLevels, onDiscardLevels,
                                onSendLevelAt,
                                resting = [], highlightID = '', onFocusOrder,
                                onCommitLevel, onResize, onNotice, positionQty = 0,
                                qtyStep = 0, quoteAsset = 'USDC', lossRoom = null,
                                trades, themeKey, palette, indicators, onIndicatorOff,
                                onIndicatorPatch, onLoadOlder,
                                hiddenLevels: hiddenLevelsKept, onHiddenLevels,
                                tool = 'cursor', drawStyle, magnet = false, drawings = [],
                                showDrawings = true, onAddDrawing, onUpdateDrawing,
                                onRemoveDrawing, onToolDone, onRestyled,
                                active = false, onCopyDrawing, copiedDrawing,
                                priceW = PRICE_W, onAxisGrip, onAxisReset, onPaint }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  // Where the level captions were last drawn. Filled during paint, read by the
  // pointer: the captions are canvas text, so there is no element to hang a
  // click on and the rectangle has to be remembered.
  const hits = useRef({})

  const [cursor, setCursor] = useState(null)
  // Which prior-day pill the pointer is on, if either. Its own state rather than
  // part of `cursor`, because it changes far less often and every change of it is
  // a repaint that nothing else needs.
  const [pdHover, setPdHover] = useState(null)
  // The levels somebody has clicked, which stay drawn across the plot until
  // clicked again. The hover opens a pill long enough to read a number off it;
  // this is for the level you want to keep looking at while price moves toward
  // it, and it is a set because two levels agreeing is exactly when the pair is
  // worth seeing at once.
  const [pdPinned, setPdPinned] = useState(() => new Set())
  // The live price drawn across the plot, switched on and off by a click on its
  // tag the way a pill switches its level. One boolean rather than a key in the
  // set above: the live price is not a pill, and its line moves every tick.
  const [livePinned, setLivePinned] = useState(false)
  // The position's levels pressed off on this chart, by pill key: the entry,
  // the target or the stop, out of sight here and drawn as usual on every
  // other chart. See POSITION_PILLS.
  //
  // Kept for the chart, not for the trade: it used to be put back once the
  // position was gone, and a chart somebody had pressed the stop off on
  // opened every next trade with it drawn again. The terminal hands in the
  // set it keeps per chart; a chart drawn without one, a blog figure, keeps
  // its own for as long as it is on screen.
  const [ownHidden, setOwnHidden] = useState(() => new Set())
  const hiddenLevels = hiddenLevelsKept || ownHidden
  const setHiddenLevels = onHiddenLevels || setOwnHidden
  // A click on the position selects it; deleting takes a second, deliberate action.
  // One click that both finds and destroys the thing is how you lose a trade plan to
  // a misplaced pan.
  const [selected, setSelected] = useState(false)
  // Which of the two levels is picked, if either.
  //
  // Separate from `selected`, which is the position as a whole: a target and a
  // stop are two orders that happen to be drawn on one chart, and taking one off
  // must not be a gesture aimed at the pair of them.
  const [pickedLevel, setPickedLevel] = useState(null)
  // Where the entry is being carried to, while it is being carried.
  //
  // Local rather than written upward on every frame, unlike the two levels. An
  // entry that moves has to go to the venue as an amendment, and an amendment
  // per mousemove is forty signed requests for one decision, so the drag is a
  // preview here and becomes one request when the mouse comes up.
  const [entryDrag, setEntryDrag] = useState(null)
  // The same, for a target or a stop being carried. See the drag branch below.
  const [levelDrag, setLevelDrag] = useState(null)
  // Right-click entry: the same two sides the keyboard offers, for when your
  // hands are on the mouse. Holds the price it was opened at rather than
  // reading the cursor later, so the order goes where you clicked even if the
  // pointer drifts on the way to the menu.
  const [menu, setMenu] = useState(null)
  // A single target or stop following the cursor, as L's entry does: right
  // click sends it at the price under the pointer, Escape lets go of it. Its
  // box says what it is worth in money and as a share of the trade as it moves,
  // which is the whole of what there is to decide before sending it.
  // { which: 'tp' | 'sl' } or null.
  const [aiming, setAiming] = useState(null)
  useEffect(() => {
    if (!aiming) return undefined
    const onKey = (e) => { if (e.key === 'Escape' && !typingInAField(e)) { e.preventDefault(); setAiming(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [aiming])
  // Let go of when there is nothing left to aim it at: the position closed, a
  // plan took its place, or the venue came to hold that level some other way.
  useEffect(() => {
    if (aimingLost(aiming, position)) setAiming(null)
  }, [aiming, position])
  // Whether the gear on the entry has its list open.
  const [gearMenu, setGearMenu] = useState(false)
  useEffect(() => {
    if (!gearMenu) return undefined
    const close = () => setGearMenu(false)
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); setGearMenu(false) } }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [gearMenu])
  // The drawing being dragged out right now, before it is anything the chart owns.
  // It lives here rather than in the store because a half-drawn line is a gesture,
  // not a drawing, letting go of the mouse outside the plot, or pressing Escape,
  // has to leave nothing behind.
  const [pending, setPending] = useState(null)
  const [pickedId, setPickedId] = useState(null)
  // Which indicator is taken hold of, by key. Kept apart from the drawing selection and
  // the position's, so Delete means exactly one thing at a time.
  const [pickedInd, setPickedInd] = useState(null)
  // Where each legend name was last drawn, in the canvas's own coordinates. Written
  // by the draw rather than computed beside it: the x of the third name is the width
  // of the first two, and only the pass that measured them knows it.
  const legendRef = useRef([])
  // The name a double-click is currently offering to remove, and the box it sits in.
  const [cross, setCross] = useState(null)
  // The line whose settings a double click opened, and where. See LineSettings.
  const [styling, setStyling] = useState(null)
  const [tip, tipFor] = useTips()
  const drag = useRef(null)

  const { size, repaint } = useCanvasSize(wrapRef, canvasRef)
  // A finger, said as the mouse the handlers below were written for. Phone only.
  useTouchChart(canvasRef, useIsPhone())

  // The oscillator takes its height off the price plot rather than overlaying it.
  // Everything downstream, the scales, the drawings, the position, the hit tests,
  // reads `plot`, so shrinking it is the whole of the change.
  // Which oscillators are on, in the order they are stacked. Read straight off the
  // settings rather than from `ind` below, because the geometry has to be known before
  // anything is computed against it.
  const oscKeys = useMemo(
    () => OSCILLATORS.filter((k) => indicators?.[k]?.on),
    [indicators],
  )

  // Each pane takes its height off the price plot rather than overlaying it. Everything
  // downstream, the scales, the drawings, the position, the hit tests, reads `plot`,
  // so shrinking it is the whole of the change.
  // The gutter is only taken while there is something to put in it. Reserving it
  // always would cost every chart 40px for switches most of them have off; the
  // resize when one is turned on is one the reader asked for.
  const sessionRows = useMemo(
    () => levelRows(session, indicators, T.dim),
    [session, indicators],
  )
  // A position or a resting order needs it as much as an indicator does: each
  // has a pill there. See wantsStrip.
  const anyLevel = wantsStrip({ sessionRows, showVwap, indicators, position, resting })
  const pdGutter = anyLevel ? PD_W : 0

  // How tall each pane is. Dragged by the border above it, see layout.js, and
  // kept on the pane's own indicator settings once the drag lets go. `subLive`
  // is the drag in progress, drawn from here and written nowhere until then,
  // so a drag across the chart is one saved setting rather than a hundred.
  const [subLive, setSubLive] = useState(null)
  const subHs = useMemo(() => subHeights(
    oscKeys, indicators,
    size.h - PAD.top - TIME_H - oscKeys.length * SUB_GAP - PLOT_H_MIN,
    subLive,
  ), [oscKeys, indicators, size.h, subLive])
  const subTotal = subHs.reduce((a, h) => a + h + SUB_GAP, 0)

  const plot = useMemo(() => ({
    x: PAD.left,
    y: PAD.top,
    w: Math.max(50, size.w - PAD.left - priceW - pdGutter),
    h: Math.max(80, size.h - PAD.top - TIME_H - subTotal),
  }), [size.w, size.h, subTotal, pdGutter, priceW])

  const subRects = useMemo(() => {
    let y = plot.y + plot.h
    return oscKeys.map((key, i) => {
      y += SUB_GAP
      const rect = { key, x: plot.x, y, w: plot.w, h: subHs[i] }
      y += subHs[i]
      return rect
    })
  }, [oscKeys, plot, subHs])

  // A border let go: each pane that moved keeps its new height. A double click
  // on the border hands null for the pane under it, which puts it back to SUB_H.
  const commitSubs = useCallback((heights) => {
    setSubLive(null)
    for (const [key, h] of Object.entries(heights)) {
      const was = indicators?.[key]?.paneH
      if (h === was || (h == null && was == null)) continue
      onIndicatorPatch?.(key, { paneH: h ?? undefined })
    }
  }, [indicators, onIndicatorPatch])

  // ---- scales ---------------------------------------------------------------

  const { range, span, toY, toPrice, bw, toX, toIndex } = useScales({
    bars, view, live, priceView, plot, priceDp,
  })

  // The visible span, hoisted out of the paint so the VWAP can be computed for
  // exactly it, and only when it changes, rather than on every live frame.
  const firstVisible = Math.max(0, Math.floor(view.start))
  const lastVisible = Math.min(bars.n - 1, Math.ceil(view.start + view.count))

  // Windowed deliberately. The series runs to seven hundred thousand bars and the
  // screen holds a few hundred; computing all of it ten times a second was 60 ms a
  // frame of work thrown away. `sessionVwap` walks back to the session open on its
  // own, so this is the same line, not a cheaper approximation of it.
  const vwap = useMemo(
    () => (showVwap ? sessionVwap(bars, firstVisible, lastVisible) : null),
    [bars, firstVisible, lastVisible, showVwap],
  )

  // Two questions, two answers.
  //
  // `dp` is what a price is: the instrument's own tick decimals, out of
  // exchangeInfo. Every actual reading on this chart takes it, the live tag,
  // the crosshair, the levels on a position, the tags a drawing puts up, so a
  // symbol that ticks in 0.0001 is read to 0.0001 and not rounded to something
  // that never traded.
  //
  // `axisDp` is what a gridline is, which is a different thing. Those are round
  // numbers chosen to fit the visible range, and printing them at the tick would
  // hang ".0" off every one of them on a chart zoomed out over two thousand
  // dollars of BTC. It is capped at the tick as well: zoomed far enough in, the
  // span alone would ask for decimals finer than the venue quotes.
  const dp = priceDp
  const axisDp = Math.min(priceDecimals(span), priceDp)

  // Every indicator, over the whole series rather than the visible window. See
  // chart/computeIndicators.js for why the window is the wrong thing to compute
  // over, and for the shape of what comes back.
  const ind = useMemo(
    () => computeIndicators(bars, indicators, { funding: fundingHistory }),
    [bars, indicators, fundingHistory],
  )

  // ---- drawings -------------------------------------------------------------

  const map = useChartMap({
    bars, firstVisible, lastVisible, toX, toY, toIndex, toPrice, bw, plot, dp, priceW,
    avwapStyle: indicators?.avwap,
  })

  // See engine/scalePills.js. One function for the painter and the hit test
  // both, so what you can point at is exactly what you can see.
  const levelPills = useCallback(() => scalePills({
    bars, vwap, vwapColour, ind, indicators, sessionRows,
    position, entryDrag, resting, plot, priceW, toY,
  }), [sessionRows, toY, plot, bars, vwap, vwapColour,
      ind, indicators, position, entryDrag, resting, priceW])

  const {
    crossSpot, zone, overPosition, inOrderSpan, restingAt, inPlot, legendAt, indicatorAt,
  } = useHitTests({
    bars, plot, subRects, position, resting, ind, vwap, vwapBands, showVwap,
    firstVisible, lastVisible, legendRef, toY, toIndex, vwapStyle: indicators?.vwap,
    hiddenLevels,
  })

  /**
   * Ask for more history when the pan gets near the front of what is loaded.
   *
   * One screen of slack, so the page is on its way before the empty space is
   * reached rather than after. The request itself is bounded and de-duplicated
   * upstream, one in flight per pane, a cap on the depth, and a stop once the
   * venue has no more, so this only has to notice; it does not have to
   * remember what it has already asked.
   */
  // Held in a ref rather than depended on: the parent hands down a fresh
  // closure every render, and depending on it would run this on every repaint
  // of a live chart rather than when the view actually moves.
  const askOlder = useRef(onLoadOlder)
  askOlder.current = onLoadOlder
  useEffect(() => {
    if (!bars.n) return
    if (view.start > view.count) return
    askOlder.current?.()
  }, [view.start, view.count, bars.n])

  // Where a click puts an anchor.
  //
  // With the magnet on it lands on the nearest of the bar's four prices instead of
  // wherever the pointer was. A level is almost always *a high* or *a close* rather
  // than a number near one, and placing it by eye leaves lines a few ticks off the
  // candle they were meant to touch, which then reads as price respecting a level
  // it never reached.
  const anchorAt = useCallback((x, y, snap = magnet) => {
    const idx = toIndex(x) - 0.5
    const price = toPrice(y)
    // Past the newest bar there is no candle to snap to, and the clamp below
    // pulled the anchor back onto the last real one, which put both ends of a
    // measure in the same place however far right the second was dropped. The
    // space is empty, so the price is whatever the pointer says.
    if (!snap || idx > bars.n - 1) return { t: barTime(bars, idx), p: price }
    const i = clamp(Math.round(idx), 0, bars.n - 1)
    return { t: barTime(bars, i), p: nearestOHLC(bars, i, price) ?? price }
  }, [bars, toIndex, toPrice, magnet])

  // How long this candle has left, while the pointer is on the live price.
  //
  // Under the tag rather than beside the timeframe, because it is a fact about
  // the price you are looking at: the number on the axis is what the bar has
  // done so far, and this is how long it has to change its mind. Only while it
  // is being asked for, a clock ticking behind an unhovered chart is a
  // re-render a second for something nobody is reading.
  //
  // A range bar has no answer. It closes on price travelled rather than on the
  // clock, so there is no moment to count to and nothing is drawn; see
  // features/chart/lib/rangespan.js for what a range bar is.
  const liveY = live?.snap?.price > 0 ? toY(live.snap.price) : NaN
  // Whether a height on the price axis is on the live price's tag, which is
  // eighteen pixels tall and centred on the price.
  const liveTagAt = (y) => isFinite(liveY) && Math.abs(y - liveY) <= 9
  const onLiveTag = cursor?.zone === 'price' && liveTagAt(cursor.y)
  const ticking = onLiveTag && !bars.times && bars.step > 0 && bars.n > 0

  // The cross that takes a level off, and which box it belongs in.
  //
  // One cross rather than four buttons. They were four because they meant four
  // different things, and they were all pinned to the right-hand end of their
  // line, up against the price axis: the far end of the line from the box that
  // names the level, so the thing being removed and the way to remove it were a
  // chart's width apart. What it does still depends on which level it is on and
  // on whether anything has filled, and that is what this works out; where it
  // goes is the box's business, and the box measures it at paint time.
  // The crosses that take levels off, and which box each belongs in.
  //
  // One per level, and there whenever the level is, rather than appearing on
  // the one box being pointed at. A cross that shows up on hover is a control
  // you have to go looking for, and the thing it removes is already drawn: if
  // the target is on the chart then the way to take it off belongs on the chart
  // beside it, not one gesture behind it.
  //
  // What each one does depends on which level it is and on whether anything has
  // filled, which is the whole reason this is worked out here rather than in
  // the paint: where they go is the box's business, and the box measures that.
  const levelCrosses = useMemo(() => {
    if (!position) return []
    const out = []
    const drop = (zone, what) => ({
      zone,
      label: `Remove the ${what}`,
      tip: `Remove the ${what}. The rest of the order stays`,
      run: () => { onDropLevel(zone); setPickedLevel((p) => (p === zone ? null : p)) },
    })
    if (position.tp > 0 && onDropLevel) out.push(drop('tp', 'target'))
    if (position.sl > 0 && onDropLevel) out.push(drop('sl', 'stop'))
    // An order that has not filled comes off the book: nothing traded, and
    // there is nothing left of it to pay for. A staged plan never reached a
    // book at all, which is what entryCrossSaid tells them apart by. A position
    // has been opened, so there the cross closes it at market, the same as Close
    // at Market in the menu. A limit at the live price was tried first and sat on
    // the book unfilled, which is not what a cross on the position means. It used
    // to take the TP and SL off and leave the position open, which is what the
    // crosses on those two lines already do, one at a time.
    if (position.pending && onCancelOrder) {
      out.push({
        zone: 'entry',
        ...entryCrossSaid(position),
        run: () => { onCancelOrder(); setSelected(false) },
      })
    } else if (onFlatten) {
      out.push({
        zone: 'entry',
        label: 'Close at market',
        tip: 'Close the whole position at market',
        run: () => onFlatten('market'),
      })
    }
    return out
  }, [position, onDropLevel, onCancelOrder, onFlatten])

  // The gear beside the entry's cross, on a position or a resting order that
  // can still be given a target or a stop, or has one added and not sent. Not
  // on a plan, which is arranged by dragging its own proposal.
  const gearZones = useMemo(
    () => (onAddLevels && showsGear(position) ? ['entry'] : []),
    [position, onAddLevels],
  )

  // See overlays/LevelItems.jsx.
  const levelItems = (done) => (
    <LevelItems
      position={position} onAddLevels={onAddLevels} onSendLevels={onSendLevels}
      onSendLevelAt={onSendLevelAt} setAiming={setAiming} done={done}
    />
  )

  // Where each of those ended up, in state rather than read off the ref.
  //
  // hits is written while painting, which happens after this has rendered, so
  // reading it here would place a button from the paint before the one that
  // made room for it: right for every frame but the first, and the first is the
  // one anybody sees. Set from inside the paint effect and compared by value,
  // because hits is rebuilt on every paint and identity alone would say
  // everything had moved every two seconds.
  //
  // The ref is what the paint compares against, see the end of the paint.
  const [levelCrossAt, setLevelCrossAt] = useState({})
  const levelCrossRef = useRef(levelCrossAt)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return undefined
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [ticking])

  const closeIn = useMemo(() => {
    if (!ticking) return null
    const opens = barTime(bars, bars.formingIndex ?? bars.n - 1)
    return isFinite(opens) ? closesIn(opens + bars.step, now) : null
  }, [ticking, bars, now])

  // What the paint draws as the position: the position itself, or with the level
  // being aimed drawn at the cursor, dashed and not sent. Only the drawing; the
  // hit zones read the real position, so the aimed line is not something a
  // press can take hold of.
  const drawnPosition = useMemo(() => {
    if (!aiming || !position || !cursor?.inPlot) return position
    return {
      ...position,
      [aiming.which]: toPrice(cursor.y),
      [`${aiming.which}Set`]: false,
      [`${aiming.which}Added`]: true,
    }
  }, [aiming, position, cursor, toPrice])

  // The anchored VWAP the next click would put down, drawn from the bar under
  // the pointer while the tool is held. One click is the whole gesture, so
  // without this the line is only seen once it is placed, and choosing the
  // anchor meant clicking, looking, deleting and clicking again. Painted as the
  // ghost a shape being dragged out already is. `aimed` keeps its path out of
  // the per anchor cache, see useChartMap.
  const aimedAvwap = useMemo(() => {
    if (tool !== 'avwap' || pending || !cursor?.inPlot) return null
    const at = anchorAt(cursor.x, cursor.y, true)
    return { id: 'aimed', tool: 'avwap', a: at, b: at, aimed: true }
  }, [tool, pending, cursor, anchorAt])

  // ---- paint ----------------------------------------------------------------

  // A layout effect, so a render asked for inside an animation frame is on the
  // canvas before that frame is shown rather than one frame behind the hand.
  useLayoutEffect(() => {
    // In this pane's own colours. The palette used to be the window's, so this
    // effect could read T as it stood; each chart carries its own now, and the
    // whole paint runs with that one in place. See withPalette.
    withPalette(palette, () => {
      const canvas = canvasRef.current
      if (!canvas) return
      const dpr = window.devicePixelRatio || 1
      const g = canvas.getContext('2d')
      // Sized only when the size changed. Assigning the width resets the canvas
      // even to the same number, which is a new backing store on every paint of
      // a chart being dragged; reset() gives the paint the same clean context
      // without it.
      // Shown at the store's own size, so the browser never stretches it by
      // the fraction of a pixel the box is wider. See backingSize.
      const { pw, ph, cssW, cssH } = backingSize(size.w, size.h, dpr)
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw
        canvas.height = ph
        canvas.style.width = `${cssW}px`
        canvas.style.height = `${cssH}px`
      } else if (g.reset) {
        g.reset()
      } else {
        canvas.width = pw
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.fillStyle = T.bg
      g.fillRect(0, 0, size.w, size.h)
      g.font = CANVAS_FONT
      g.textBaseline = 'middle'

      // Everything past here is chart/paint.js, and the order it draws in is
      // the behaviour. This effect owns the canvas and nothing else.
      const S = {
        bars, view, size, plot, range, bw, dpr, firstVisible, lastVisible, priceW,
        toX, toY, toPrice, map,
        dp, axisDp, quoteAsset, lossRoom,
        live, vwap, vwapBands, vwapColour, ind, indicators, subRects,
        drawings, showDrawings, trades, position: drawnPosition, positionQty, resting,
        pending: pending || aimedAvwap,
        levelPills, pdHover, pdPinned, livePinned, hiddenLevels,
        cursor, magnet, pickedId, pickedInd, pickedLevel, entryDrag, levelDrag,
        crossZones: levelCrosses.map((c) => c.zone),
        gearZones,
        aiming,
        closeIn,
        highlightID,
        legendRef, hits,
      }
      paintChart(g, S)
      // Last, over everything the chart drew. Only the blog's figures pass it.
      onPaint?.(g, S)

      // Where the box put the cross, now that it has been measured. Compared
      // field by field: hits is rebuilt on every paint, so the object is always
      // a new one and identity would say "moved" every two seconds.
      const slots = {}
      for (const c of levelCrosses) {
        const s = hits.current[c.zone]?.cross
        if (s) slots[c.zone] = s
      }
      // The gear's square, measured by the same box.
      for (const z of gearZones) {
        const s = hits.current[z]?.gear
        if (s) slots[`${z}-gear`] = s
      }
      // The entry's box itself, so a staged plan's strip can start where the
      // box and its buttons end. See EntryStrip.
      const box = hits.current.entry
      if (box) slots['entry-box'] = { x: box.x, y: box.y, w: box.w, h: box.h }
      //
      // An unchanged set never reaches setLevelCrossAt at all. Handing React the
      // same object through an updater is not enough: React only drops a same
      // value update before rendering when the component has nothing else
      // queued, and the first click of a two point tool leaves the half drawn
      // shape's update queued. This is a layout effect that runs after every
      // commit, so each commit forced a render, that render committed, and this
      // ran again until React stopped with "Maximum update depth exceeded". The
      // canvas size did the same once, see useCanvasSize, and
      // test/chart-fast-clicks.test.jsx is there so neither comes back.
      const cur = levelCrossRef.current
      const was = Object.keys(cur)
      const keys = Object.keys(slots)
      const same = was.length === keys.length && keys.every((z) => {
        const a = cur[z]
        const b = slots[z]
        return a && b && a.x === b.x && a.y === b.y
          && a.w === b.w && a.h === b.h && a.ink === b.ink
      })
      if (!same) {
        levelCrossRef.current = slots
        setLevelCrossAt(slots)
      }
    })
    // span, priceView and themeKey are not read above and are dependencies
    // anyway: each is a change the canvas has to be redrawn for. themeKey in
    // particular is how a palette edit reaches a chart, T is mutated in place,
    // so nothing else about this effect would tell React anything had happened.
    //
    // repaint is the same trick for the canvas being emptied under us rather
    // than the picture changing: see the effect that moves it.
  }, [repaint, palette, bars, view, size, cursor, magnet, range, span, plot, toY, toX, toPrice,
      bw, live, priceView, vwap, firstVisible, lastVisible, drawnPosition,
      pickedLevel, entryDrag, levelDrag, positionQty, quoteAsset, lossRoom,
      trades, dp, map, drawings, showDrawings, pending, aimedAvwap, pickedId, themeKey,
      vwapBands, vwapColour, pickedInd, subRects, axisDp,
      sessionRows, pdHover, pdPinned, livePinned, hiddenLevels, levelPills,
      ind, indicators, levelCrosses, gearZones, aiming, priceW, onPaint,
      resting, highlightID, closeIn])

  // ---- interaction ----------------------------------------------------------

  // What it takes for a press to have drawn a shape rather than to have been the
  // first click of a click-move-click.
  //
  // Distance alone was the old test, at two pixels, and it is not enough: a hand
  // that clicks and then throws the pointer at the second point has already
  // travelled twenty pixels by the time the button comes up, so the line was
  // finished at a place nobody chose. A shape dragged out on purpose is held
  // down for longer than a flick, so both are asked for.
  //
  // The bias is deliberate. Reading a drag as a click leaves the shape live and
  // waiting for one more click, which costs nothing; reading a click as a drag
  // ends the line where the pointer happened to be, which is the bug.
  const DRAW_DRAG_PX = 10
  const DRAW_DRAG_MS = 140

  const drewByDragging = (d) => (d.travel || 0) >= DRAW_DRAG_PX
    && Date.now() - (d.t0 || 0) >= DRAW_DRAG_MS


  // See engine/view.js.
  const clampView = useCallback((start, count) => clampViewTo(start, count, bars.n), [bars.n])

  // Everything the wheel handler needs, refreshed each render.
  //
  // The listener below is attached exactly once, and that is the point. Attaching it
  // with these values in the dependency array instead looks natural and is broken:
  // `view` is a new object every render and the live feed re-renders ten times a
  // second, so the listener was being torn down and rebuilt 10x/s and wheel events
  // landing in the gap were silently dropped. Reading through a ref keeps the
  // handler stable and always current.
  const live_ = useRef(null)
  live_.current = { view, range, span, plot, zone, toIndex, clampView,
                    setView, priceView, setPriceView }

  // Non-passive, or preventDefault is ignored and the page scrolls behind the chart.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    // What the wheels so far this frame have asked for, applied once it comes.
    // A trackpad sends a wheel event every few milliseconds, and each one is
    // measured from the one before rather than from the last render, so ticks
    // that land in the same frame add up instead of overwriting each other.
    const want = { id: 0, view: null, price: null }
    const apply = () => {
      const s = live_.current
      want.id = 0
      if (want.price) s.setPriceView(want.price)
      if (want.view) s.setView(want.view)
      want.price = null
      want.view = null
    }
    const later = () => { if (!want.id) want.id = requestAnimationFrame(apply) }
    const onWheel = (e) => {
      e.preventDefault()
      const s = live_.current
      if (!s) return
      const range = want.price || s.range
      const view = want.view || s.view
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top

      if (s.zone(x, y) === 'price') {
        // Wheel over the price axis scales price, matching the drag on the same strip.
        const factor = e.deltaY > 0 ? 1.1 : 1 / 1.1
        const mid = (range.lo + range.hi) / 2
        const half = ((range.hi - range.lo || 1) / 2) * factor
        want.price = { lo: mid - half, hi: mid + half }
        later()
        return
      }
      // Wheeling over the chart body changes time and nothing else.
      //
      // Auto-fit sizes the price scale to whichever bars are on screen, so
      // zooming out used to pull in older, wider bars and rescale price as a
      // side effect, the candles you were looking at shrank vertically
      // because of bars you had not looked at yet. Two axes moving from one
      // gesture makes the chart feel like it is deciding things for you.
      //
      // So the first wheel over the body pins the range it is currently
      // showing. Dragging vertically already drops out of auto-fit for the
      // same reason, and a double-click on the price axis turns it back on.
      if (!s.priceView && !want.price) want.price = { ...range }

      const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15
      const next = s.clampView(view.start, view.count * factor)
      // Zoom about the right edge, not the pointer.
      //
      // Anchoring to the cursor sounds better and is worse to use. The bar
      // under the pointer stays put, but everything else slides past it, so the
      // view you get depends on where the mouse happened to be resting, and
      // zooming out then back in leaves you somewhere else entirely, because
      // the anchor moved with your hand between the two gestures.
      //
      // The right edge is fixed, so the operation is its own inverse: out then
      // in returns exactly the range you started from. It also keeps the newest
      // candle where it always is, which is the thing you are usually zooming
      // in order to look at. This is what TradingView does, and the reason is
      // the same.
      const rightEdge = view.start + view.count
      want.view = s.clampView(rightEdge - next.count, next.count)
      later()
      // The price scale is deliberately left alone. Zooming the time axis used to
      // clear it, which meant a scale set by dragging the price strip survived
      // exactly until the next scroll, the two gestures fought, and the one that
      // took more care to perform was the one that lost.
      //
      // Auto-fit is still one double-click on the price axis away, which is the
      // same strip a manual scale is dragged from, so nothing here traps the view.
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      cancelAnimationFrame(want.id)
    }
  }, [])


  const commitDrawing = useCallback((d) => {
    setPending(null)
    // `awaiting` is a fact about the gesture, not about the drawing, and storing it
    // would leave a saved line believing it is still being drawn.
    const { awaiting, ...clean } = d               // eslint-disable-line no-unused-vars
    onAddDrawing?.(clean)
    onToolDone?.('commit')
  }, [onAddDrawing, onToolDone])

  const cancelDrawing = useCallback(() => {
    setPending(null)
    onToolDone?.('cancel')
  }, [onToolDone])

  const { sizing, setSizing, resize, setResize, askResize, openSizing } = useLevelSizing({
    hits, position, positionQty, qtyStep, onNotice,
  })


  // The pointer, in chart/useChartPointer.js. It is where orders are sent from,
  // so it moved whole rather than in pieces, and everything it reads or changes
  // is named in the object below.
  const { onDown, onMove, onUp, onDouble, onContext } = useChartPointer({
    canvasRef, drag, hits, legendRef,
    bars, view, plot, range, map, toY, toPrice, toIndex, inPlot, zone,
    arm, tool, drawStyle, position, positionQty, pending, drawings, showDrawings,
    pickedId, levelPills, liveTagAt, menu,
    setView, setPriceView, setCursor, setMenu, setPending,
    setCross, setPickedId, setPickedInd, setPickedLevel, setSelected,
    setEntryDrag, setLevelDrag, setPdHover, setPdPinned, setLivePinned,
    hiddenLevels, setHiddenLevels,
    setStyling,
    anchorAt, cancelDrawing, clampView, commitDrawing, crossSpot, drewByDragging,
    indicatorAt, legendAt, openSizing, overPosition, inOrderSpan, restingAt,
    onFocusOrder,
    onFire, onCommitEntry, onCommitLevel, onResize, onUpdateDrawing,
    onSendLevels,
    aiming, setAiming, onSendLevelAt,
    subRects, setSubLive, commitSubs,
  })

  // The cross is placed in the canvas's own coordinates, so anything that moves the
  // names underneath takes it down rather than leaving it pointing at whatever slid
  // into that spot. Turning the indicator off is one of these: the legend closes up.
  useEffect(() => {
    setCross(null)
  }, [plot.x, plot.y, plot.w, plot.h, indicators, tool])

  useEffect(() => { if (!position) setSelected(false) }, [position])

  // The pointer has not moved, but what is under it has.
  //
  // `i` is which bar the cursor is over, and it is the one part of the cursor
  // that is not a fact about the pointer: it is worked out from the view, so a
  // zoom or a pan with the hand held still leaves it describing a view that is
  // gone. The crosshair is drawn down the middle of bar `i` and the legend
  // reads that bar's candle, so both slid off the pointer on every wheel click
  // and came back only on the next mousemove, the one gesture that recomputed
  // it.
  //
  // Returning the same object where the answer has not changed matters: this
  // runs whenever the mapping does, and a fresh cursor object each time would
  // repaint the chart for nothing.
  useEffect(() => {
    setCursor((c) => {
      if (!c) return c
      const i = toIndex(c.x)
      return i === c.i ? c : { ...c, i }
    })
  }, [toIndex])

  // Picking up a tool puts down whatever was selected, and putting a tool down
  // abandons a shape half drawn. Neither survives the other: a Delete meant for a
  // trend line must not reach a position, and a rubber band left hanging after the
  // rail switched back to the cursor would follow the pointer with no way to finish.
  useEffect(() => {
    setPending(null)
    if (tool !== 'cursor') {
      setPickedId(null)
      setPickedInd(null)
    }
  }, [tool])

  useChartKeys({
    drag, position, pending, pickedId, pickedInd, cross, selected, pickedLevel,
    levelDrag, entryDrag, menu, gearMenu, sizing, resize, aiming,
    setCross, setPickedId, setPickedInd, setSelected, setPickedLevel,
    setLevelDrag, setEntryDrag,
    cancelDrawing, onRemoveDrawing, onIndicatorOff, onDropLevel, onCancelOrder,
    onDiscardPosition, onDiscardLevels,
    active, map, drawings, showDrawings, onAddDrawing, onCopyDrawing, copiedDrawing,
    onUpdateDrawing,
  })


  // The drawing a click picked, and where to put the cross that removes it.
  //
  // Recomputed rather than remembered: the shape is anchored in time and price,
  // so panning or zooming moves it and a spot worked out once would be left
  // pointing at whatever slid into that place. Same reason the indicator cross
  // is taken down when the plot changes.
  const pickedDrawing = useMemo(
    () => (pickedId && showDrawings ? drawings.find((d) => d.id === pickedId) : null),
    [pickedId, showDrawings, drawings],
  )
  const dropAt = useMemo(
    () => (pickedDrawing ? crossAt(pickedDrawing, map, plot) : null),
    [pickedDrawing, map, plot],
  )

  const hovered = cursor?.inPlot && cursor.i >= 0 && cursor.i < bars.n
    ? Math.floor(cursor.i) : -1
  // The three lines a hand can take hold of. The entry is one of them while
  // nothing has filled at it, and it has to be named here as well as in zone(),
  // or the line drags without ever having said that it would.
  const onLevel = cursor?.zone === 'tp' || cursor?.zone === 'sl' || cursor?.zone === 'entry'
  const overDrawing = tool === 'cursor' && showDrawings && cursor
    && !!pick(drawings, cursor.x, cursor.y, map)
  // The border of a selected fib under the pointer, or the one being dragged,
  // which says by its arrows which way it resizes. See edgeAt.
  const edge = drag.current?.zone === 'anchor' && drag.current.axis ? drag.current
    : tool === 'cursor' && showDrawings && cursor && pickedDrawing && !drag.current
      ? edgeAt(pickedDrawing, cursor.x, cursor.y, map) : null
  // An indicator's line on the price chart, its name in the legend, or anywhere
  // in a pane of its own: what a click there selects instead of the chart behind
  // it. The whole pane, because the whole pane is what a click there selects.
  const overIndicator = tool === 'cursor' && cursor && !drag.current
    && (!!legendAt(cursor.x, cursor.y) || !!indicatorAt(cursor.x, cursor.y))
  const cursorStyle = cursor?.zone === 'split' || drag.current?.zone === 'split' ? 'row-resize'
    : tool !== 'cursor' ? 'crosshair'
    : edge ? (edge.axis === 'p' ? 'ns-resize' : 'ew-resize')
    // A drawing in the hand keeps the arrows it showed under the pointer, so a
    // press that took hold of it never looks like the closed hand of a pan.
    : drag.current?.zone === 'drawing' || drag.current?.zone === 'anchor' ? 'move'
    : overDrawing ? 'move'
    : drag.current?.zone === 'plot' ? 'grabbing'
    : onLevel || drag.current?.zone === 'tp' || drag.current?.zone === 'sl'
      || drag.current?.zone === 'entry' ? 'ns-resize'
    : cursor?.zone === 'price' ? 'ns-resize'
    : cursor?.zone === 'time' ? 'ew-resize'
    : cursor && overPosition(cursor.x, cursor.y) ? 'pointer'
    : overIndicator ? 'pointer'
    : 'crosshair'

  return (
    <div className="chart-wrap" ref={wrapRef} style={{ '--price-w': `${priceW}px` }}>
      <canvas
        ref={canvasRef}
        className="chart-canvas"
        style={{ cursor: cursorStyle }}
        onMouseMove={onMove}
        onMouseDown={onDown}
        onMouseUp={onUp}
        onDoubleClick={onDouble}
        onContextMenu={onContext}
        onMouseLeave={() => {
          setCursor(null)
          setPdHover(null)
          // A shape dragged off the edge of the chart is finished at the edge, the
          // same way a pan simply stops there. Abandoning it instead would throw away
          // work over a hand that overshot by a few pixels.
          if (drag.current?.zone === 'draw' && pending) {
            // Finished at the edge, the same way a pan simply stops there, unless the
            // tool does not draw by dragging, in which case the button being down means
            // nothing and the shape is still waiting for its second click.
            const d = drag.current
            if (drewByDragging(d) && (d.drags || d.closing)) {
              commitDrawing({ ...pending, b: d.at || pending.b })
            } else if (d.drags !== false) {
              cancelDrawing()
            }
          }
          // A level or an entry carried off the edge of the chart goes back to
          // the price the venue has it at. Nothing was committed, that happens
          // on the release, and the release is not coming, because the mouse
          // came up somewhere this canvas will never hear about. Leaving these
          // set would strand the line at the last pixel it was dragged to: drawn
          // at a price nothing holds, and no gesture left that could clear it.
          setLevelDrag(null)
          setEntryDrag(null)
          // A border carried off the edge stays where it got to, the way a pan
          // stops at the edge: a pane pulled down past the bottom of the chart
          // was being made as tall as it would go, and it is.
          if (drag.current?.zone === 'split') {
            if (subLive) commitSubs(subLive)
            else setSubLive(null)
          }
          drag.current = null
        }}
      />
      {/* The left edge of the price axis, to drag it narrower and back. An
          element over the canvas rather than a zone inside it, so the gesture
          never passes through the handlers that send orders. Most of it sits
          over the axis, where the first 8px are empty, so it takes as little
          of the plot's edge as it can. A double click puts the default back.
          The width itself is the pane's, see ChartPane. */}
      {onAxisGrip && (
        <div
          className="axis-grip"
          style={{ left: `${plot.x + plot.w - 2}px` }}
          onMouseDown={onAxisGrip}
          onDoubleClick={onAxisReset}
          role="separator"
          aria-orientation="vertical"
        />
      )}
      {/* The cross a double-clicked legend name puts up. A real button over the
          canvas rather than a shape drawn into it: it wants a hover state, a focus
          ring and a hit box the pointer can find, and all three are free here and
          hand-built in there. Placed in the gap after the name it belongs to. */}
      {/* The way off a drawing for a hand already on the mouse, next to the
          anchor the click landed on. Delete does the same thing and always has;
          this is the half of it that can be seen.

          What it removes is the drawing, which is one record however many charts
          are showing it: a drawing made while the rail was linked comes off all
          of them, and one made while it was unlinked exists only on its own
          chart and comes off that. Nothing here has to know which, the switch
          decided that when the drawing was made. */}
      {/* Its settings, the menu a double-click opens, beside the cross and
          on the near side of it. The measure has none: it is coloured by
          which way it was dragged. */}
      {pickedDrawing && dropAt && pickedDrawing.tool !== 'measure' && (
        <button
          className="leg-btn leg-gear"
          style={{ left: `${dropAt.x}px`, top: `${dropAt.y}px` }}
          {...tipFor('Settings')}
          aria-label="Drawing settings"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setStyling(pickedDrawing.tool === 'avwap'
            ? { kind: 'ind', key: 'avwap' }
            : { kind: 'draw', id: pickedDrawing.id })}
        >
          <Icon id="gear" size={16} stroke={2.2} />
        </button>
      )}
      {pickedDrawing && dropAt && onRemoveDrawing && (
        <button
          className="leg-btn leg-x"
          style={{
            left: `${dropAt.x + (pickedDrawing.tool !== 'measure' ? LEG_STEP : 0)}px`,
            top: `${dropAt.y}px`,
          }}
          {...tipFor('Remove this drawing', 'Delete')}
          aria-label="Remove this drawing"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => {
            onRemoveDrawing(pickedDrawing.id)
            setPickedId(null)
          }}
        >
          <Icon id="close" size={16} stroke={2.6} />
        </button>
      )}
      {/* The indicator's settings, where the cross used to sit, so neither
          covers the end of its name; the cross moves one along. */}
      {cross && (
        <button
          className="leg-btn leg-gear"
          style={{ left: `${cross.x}px`, top: `${cross.y}px` }}
          {...tipFor('Settings')}
          aria-label={`${cross.key} settings`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setStyling({ kind: 'ind', key: cross.key })}
        >
          <Icon id="gear" size={16} stroke={2.2} />
        </button>
      )}
      {cross && (
        <button
          className="leg-btn leg-x"
          style={{ left: `${cross.x + LEG_STEP}px`, top: `${cross.y}px` }}
          onClick={() => {
            // Switched off rather than thrown away, the same as the Delete key does:
            // the period and the colour stay in the panel where you left them. A
            // cross on a VWAP band takes the VWAP off with its bands; hiding the
            // bands alone is a switch in the VWAP's gear in the indicator panel.
            onIndicatorOff?.(cross.key)
            setCross(null)
            setPickedInd(null)
          }}
          aria-label={`remove ${cross.key}`}
        >
          <Icon id="close" size={16} stroke={2.6} />
        </button>
      )}
      <LineSettings
        target={styling}
        indicators={indicators}
        onIndicatorPatch={onIndicatorPatch}
        drawings={drawings}
        onUpdateDrawing={onUpdateDrawing}
        onClose={() => setStyling(null)}
        dp={dp}
        onRestyled={onRestyled}
      />
      {/* Stood down while an indicator is selected. The bar sits exactly over the
          legend, and the legend is where the cross that removes an indicator is
          drawn, so leaving it up hides the one control the click just asked
          for. Moving on or clicking away brings it straight back. */}
      {hovered >= 0 && !cross && <Ohlc bars={bars} hovered={hovered} dp={dp} />}
      {/* Retyping what a level is worth. */}
      {sizing && (
        <RiskEdit
          what={sizing.what}
          value={sizing.value}
          quoteAsset={quoteAsset}
          x={sizing.x}
          y={sizing.y}
          onCommit={(want) => askResize(sizing.zone, want)}
          onClose={() => setSizing(null)}
        />
      )}
      {/* What the retyped level would do, before it does it. */}
      {resize && (
        <ResizeAsk
          zone={resize.zone}
          money={resize.money}
          level={resize.level}
          fromQty={resize.fromQty}
          toQty={resize.toQty}
          entry={resize.entry}
          dp={dp}
          quoteAsset={quoteAsset}
          staged={resize.staged}
          onConfirm={() => {
            const r = resize
            setResize(null)
            onResize?.(r.zone, r.money)
          }}
          onClose={() => setResize(null)}
        />
      )}

      <LevelButtons
        levelCrosses={levelCrosses} levelCrossAt={levelCrossAt} gearZones={gearZones}
        gearMenu={gearMenu} setGearMenu={setGearMenu} plot={plot} tipFor={tipFor}
        levelItems={levelItems}
      />
      {menu && (
        <ChartMenu
          menu={menu} setMenu={setMenu} plot={plot} priceDp={priceDp} position={position}
          levelItems={levelItems} onFire={onFire} onFlatten={onFlatten}
          onCancelOrder={onCancelOrder} onDiscardPosition={onDiscardPosition}
          onRemoveDrawing={onRemoveDrawing}
        />
      )}
      {/* The anchored VWAP picked up and not yet put down: what the next
          click does. Gone as soon as a candle is clicked, which puts the tool
          down, or on Esc. On every chart, since a click on any of them anchors
          one. */}
      {tool === 'avwap' && (
        <div className="draw-hint" style={{ left: plot.x, width: plot.w, top: plot.y + 10 }}>
          <span className="arm-click">
            <b>Click a candle</b> to anchor the VWAP
            <em>{String.fromCharCode(183)}</em>
            <b className="dim">Esc</b> cancel
          </span>
        </div>
      )}
      <LevelHints
        arm={arm} aiming={aiming} cursor={cursor} position={position} plot={plot} toY={toY}
      />
      {/* Armed entry, or a staged plan: the strip that says how to send it.
          See EntryStrip. */}
      {(arm || position?.staged) && (
        <EntryStrip
          arm={arm} position={position} entryDrag={entryDrag} live={live} cursor={cursor}
          toPrice={toPrice} toY={toY} plot={plot} priceDp={priceDp} onFire={onFire}
          boxEnd={entryBoxEnd(levelCrossAt)}
        />
      )}

      <Tip tip={tip} />
    </div>
  )
}

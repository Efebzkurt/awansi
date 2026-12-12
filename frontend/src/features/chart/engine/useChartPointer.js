// What the pointer does to the chart.
//
// The five handlers the canvas is given, press, move, release, double-click,
// right-click, and the context menu's own dismissal, which belongs with them
// because onContext is what opens it.
//
// This is where orders are sent from. Drag-to-place, arm-and-fire, and dragging
// a level all live here, and each of them ends in a call that reaches an
// exchange. That is why it is the last thing in this file to have been moved and
// why it moved whole: the bodies below are what they were, and what they used to
// close over arrives in one object instead.
//
// They are plain functions rather than useCallbacks, which is deliberate and
// unchanged: they are rebuilt on every render, so they always read the render's
// own state. A memoised handler here would be a handler holding a stale price.

import { useEffect, useRef } from 'react'
import {
  pick, handleAt, edgeAt, moveBy, setAnchor, newDrawing, toolPoints, dragDraws,
} from '../lib/drawings'
import { useEscape } from '../../../shared/lib/dismiss.js'
import { addedToSend, planSendButton } from '../../ticket/levels.js'
import {
  PRICE_DRAG_PX, GRAB_PX, DRAG_SLOP, splitAt, dragSplit, pressWasClick,
} from './layout.js'
import { POSITION_PILLS, levelShown, toggled } from './scalePills.js'

export function useChartPointer(S) {
  const {
    // The canvas and the four mutable things a gesture writes through: what is
    // being dragged, where the level captions and legend rows were painted, and
    // the hit zones beside the axis.
    canvasRef, drag, hits, legendRef,

    // The window on the series, and the functions that turn one coordinate into
    // another. See the rules at the top of Chart.jsx.
    bars, view, plot, range, map, toY, toPrice, toIndex, inPlot, zone,

    // What is on the chart and what is being done to it. `drawStyle` is the
    // colour and thickness the tool last drew in, see toolStyle in useDrawings.
    arm, tool, drawStyle, position, positionQty, pending, drawings, showDrawings,
    pickedId, levelPills, liveTagAt, menu,

    // Everything a gesture changes.
    setView, setPriceView, setCursor, setCross, setMenu, setPending,
    setPickedId, setPickedInd, setPickedLevel, setSelected,
    setEntryDrag, setLevelDrag, setPdHover, setPdPinned, setLivePinned,
    hiddenLevels, setHiddenLevels,
    // What a double click opens the settings of. See LineSettings.
    setStyling,

    // The chart's own helpers, which stay in the component because other things
    // there read them too.
    anchorAt, cancelDrawing, clampView, commitDrawing, crossSpot, drewByDragging,
    indicatorAt, legendAt, openSizing, overPosition, inOrderSpan, restingAt,
    onFocusOrder,

    // And the callbacks that leave this machine: three of these send an order.
    onFire, onCommitEntry, onCommitLevel, onResize, onUpdateDrawing,
    // And the send for a target or a stop added from the gear.
    onSendLevels,

    // A single target or stop following the cursor, and the right click that
    // sends it.
    aiming, setAiming, onSendLevelAt,

    // The oscillator panes, and the heights a dragged border is showing and
    // then keeping.
    subRects, setSubLive, commitSubs,
  } = S

// The view and the price scale a drag has asked for, applied once a frame.
//
// A mouse reports five hundred or a thousand times a second and the screen
// shows sixty. Setting state on every one of those re-rendered the pane and
// repainted the canvas for pictures nobody saw, and the ones they did see
// arrived late behind the queue. Every drag here is measured from where it
// started rather than from the last move, so keeping only the newest target
// loses nothing: the frame draws where the hand is now.
const frame = useRef({ id: 0, view: undefined, price: undefined, subs: undefined })
const flushFrame = () => {
  const f = frame.current
  if (f.id) cancelAnimationFrame(f.id)
  f.id = 0
  const { view: nextView, price, subs } = f
  f.view = undefined
  f.price = undefined
  f.subs = undefined
  if (nextView !== undefined) setView(nextView)
  if (price !== undefined) setPriceView(price)
  if (subs !== undefined) setSubLive(subs)
}

// The heights a border drag leaves, keyed by indicator, which is how the
// chart reads them and how they are kept.
const splitHeights = (d, clientY) => {
  const hs = dragSplit(d.index, clientY - d.y, d.from, d.plotH)
  const out = {}
  d.keys.forEach((k, i) => { out[k] = hs[i] })
  return out
}
const inFrame = (key, value) => {
  const f = frame.current
  f[key] = value
  if (!f.id) f.id = requestAnimationFrame(flushFrame)
}
useEffect(() => () => cancelAnimationFrame(frame.current.id), [])

// When the current press went down, and how the last one ended. The browser
// calls two presses a double click whatever the second one did, so onDouble
// reads this to tell a second click from a second press that dragged or held.
const pressAt = useRef(0)
const lastPress = useRef(null)

// The pill under a point, or null.
//
// Searched backwards, so the one on top of a stack is the one that answers,
// the same rule the drawings use. Two pixels of slack on the sides because a
// pill is 40px of strip and the press that opens it should not have to be
// accurate to the edge.
const pillAt = (x, y) => {
  const pills = levelPills()
  for (let i = pills.length - 1; i >= 0; i--) {
    const p = pills[i]
    // p.lead is the room its caret took out of the axis, and a box you can see
    // but not press is worse than one you can do neither with.
    if (x >= p.x - (p.lead || 0) - 2 && x <= p.x + p.w + 2 && Math.abs(y - p.y) <= 9) return p
  }
  return null
}

// A press on a level's box, held until it is known whether it is a tap or a
// carry. `off` is where on the box the press landed, measured from the line,
// so the level moves with the hand rather than jumping to the pointer.
const boxDrag = (zone, level, e, y, extra = {}) => ({
  zone,
  box: true,
  off: level > 0 ? y - toY(level) : 0,
  onPosition: true,
  x: e.clientX,
  y: e.clientY,
  moved: false,
  ...extra,
})

const onDown = (e) => {
  // Left button only. mousedown fires for the right button too, and with a limit
  // armed that would take the long side here and then the short side in the context
  // handler a moment later, one right click asking for two opposite orders, of
  // which the first one to arrive wins. Nothing else below wants the right button
  // either: it opens the menu, cancels a drawing, or is the short side of an entry.
  if (e.button !== 0) return
  pressAt.current = Date.now()
  lastPress.current = null
  // Any press on the chart puts the cross away. The double-click that raises one
  // arrives after two presses of its own, so this does not fight it, and the
  // button itself is over the canvas rather than in it, so clicking the cross is
  // not a press this handler ever sees.
  setCross(null)
  const rect = canvasRef.current.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top

  // A press on a level's pill draws that level across the chart, and a second
  // press takes it away.
  //
  // First, because the pills sit beyond the price axis where nothing else on
  // this chart is: a press out there is for them or it is for nothing, and
  // falling through would take hold of the view and start a pan from a strip
  // that does not pan.
  //
  // The pill already opens on hover to show the number. What a click adds is
  // the line, for the level you are waiting on rather than the one you are
  // reading, a hover cannot survive the pointer going back to the chart, and
  // that is where the pointer has to be.
  const pill = pillAt(x, y)
  // The position's own pills hide and show their level instead, on this chart
  // alone. A level going out of sight is let go of too, so the next keystroke
  // cannot act on a line nobody can see. See POSITION_PILLS.
  const which = pill && POSITION_PILLS[pill.key]
  if (which && setHiddenLevels) {
    if (levelShown(hiddenLevels, which)) setPickedLevel((cur) => (cur === which ? null : cur))
    setHiddenLevels((prev) => toggled(prev, pill.key))
    return
  }
  if (pill) {
    setPdPinned((prev) => toggled(prev, pill.key))
    return
  }

  // A press on what a level is worth, on an order that has not filled.
  //
  // The caption says "SL 76,900 -1.30% -20.00 USDT", and the last figure is
  // the only one on this chart that is an outcome rather than a level: it is
  // what this trade loses if the stop is hit. Making it typeable makes the
  // size follow from the risk instead of the other way round, write 40
  // where it says 20 and the order doubles, because the stop has not moved
  // and the only free variable left is how much is on.
  //
  // Only while the order is unfilled. A position's size is what the exchange
  // filled, and no amount of typing changes what has already traded.
  //
  // Opened on the release of a press that stayed put, not on the press. The
  // box is also where the hand takes hold of the level, and a press that
  // opened the field at once left a box that could be typed in and never
  // carried. A tap types, a hold and a move carries, see the boxes below.
  if (position?.pending && onResize && !drag.current) {
    for (const zone of ['sl', 'tp']) {
      const h = hits.current[zone]
      const level = zone === 'sl' ? position.sl : position.tp
      if (!h || !(level > 0) || !(positionQty > 0)) continue
      if (x < h.x || x > h.x + h.w || y < h.y || y > h.y + h.h) continue
      drag.current = boxDrag(zone, level, e, y, { sizing: true })
      return
    }
  }

  // An armed limit is fired with the mouse: left click takes the long side, right
  // click the short one. Nothing else on the chart gets that click. Arming L is
  // about as deliberate as a gesture here gets, and losing it to a pan, or worse,
  // to the first click of a trend line, would cost the entry you were waiting for.
  //
  // Only until the plan exists, and only the side. Once the plan is on the chart
  // the left button goes back to being the chart's: it takes hold of a line if it
  // landed on one, and otherwise pans. The click that sends is the right one,
  // whichever side was chosen here, see onContext and planSendButton.
  //
  // Firing on the press was right for the click that places the entry, where
  // the price is the pixel the button went down on, and wrong for every press
  // after it. Arranging a plan means looking at it against the chart, which
  // means moving the chart, and the whole plot had become one button: a press
  // meant to drag the view somewhere put the entry there instead.
  if (arm?.mode === 'limit' && inPlot(x, y) && !position?.staged) {
    onFire?.('long', 'limit', toPrice(y))
    return
  }

  // A press on the border above an oscillator pane takes hold of its height.
  // Ahead of the drawing tools as well as the pan: the border is in no plot,
  // so there is nothing there to draw on, and a pencil in hand is no reason
  // the pane under it cannot be made taller.
  const split = splitAt(x, y, plot, subRects)
  if (split >= 0) {
    drag.current = {
      zone: 'split', index: split, x: e.clientX, y: e.clientY, moved: false,
      keys: subRects.map((r) => r.key), from: subRects.map((r) => r.h), plotH: plot.h,
    }
    return
  }

  // A press on a level's box does what a press on its line does.
  //
  // The box and the line are one object. The box is the near end of the line,
  // drawn in the line's own colour for exactly that reason, and it is the part
  // of that object with any size to it: the line is three pixels of chart and
  // the box is the thing under the hand. Picking the level only from the line
  // meant the easiest half to hit was the half that did nothing, and the box
  // opens to show what the level is worth, so the reader was clicking the
  // figures and being told nothing.
  //
  // After the arm, which still wins: a press while armed is an order, wherever
  // on the plot it lands. Before the drawing tools and the drag, because a box
  // is a place to point at rather than a place to draw from or pan by.
  //
  // Including the drag. The box is the part of the line the hand reaches for,
  // so taking hold of it and moving is carrying the level, the same as from
  // the line. This picked the level on the press and stopped there, which
  // left a box that opened its figures when it was meant to be carried. What
  // it opens now waits for the release, and only for a press that stayed put:
  // a tap shows what the level is worth, a hold and a move carries it.
  if (!drag.current) {
    for (const zone of ['tp', 'sl', 'entry']) {
      const h = hits.current[zone]
      if (!h) continue
      if (x < h.x || x > h.x + h.w || y < h.y || y > h.y + h.h) continue
      // A level the hand may carry: a target or a stop always, the entry only
      // where zone() lets its line be taken hold of, an unfilled limit.
      const carried = zone !== 'entry'
        || (position?.pending && position.kind !== 'market')
      if (!carried) {
        setPickedLevel(zone)
        // The entry's box selects the position the way its line does. The other
        // two do not: selecting is about the order as a whole, and a target is
        // one level of it.
        setSelected(true)
        return
      }
      const level = zone === 'entry' ? position?.entry : zone === 'tp' ? position?.tp : position?.sl
      drag.current = boxDrag(zone, level, e, y)
      return
    }
  }

  if (tool !== 'cursor') {
    if (!inPlot(x, y)) return                    // the axes are not a canvas
    // An anchored VWAP starts on a bar, not between two, so it always snaps,
    // magnet or not: its anchor is the open of the bar under the pointer.
    const at = anchorAt(x, y, tool === 'avwap' ? true : undefined)
    // The second point of a click-move-click.
    //
    // Placed on the press but committed on the release, so a hand that presses and
    // then keeps moving is still adjusting rather than finished. This used to commit
    // on the press itself, which made mixing the two gestures a trap: click once to
    // start, then reach for the drag everyone else's chart wants, and the shape was
    // already finished at zero size before the drag began.
    if (pending?.awaiting) {
      setPending((p) => (p ? { ...p, b: at, awaiting: false } : p))
      drag.current = {
        zone: 'draw', x: e.clientX, y: e.clientY, moved: false, at, closing: true,
        t0: Date.now(), travel: 0,
      }
      return
    }
    // In the tool's last style from the first frame, so the shape being dragged
    // out is already the colour it will be kept in.
    const d = { ...newDrawing(tool, at), ...drawStyle }
    if (toolPoints(tool) === 1) {
      commitDrawing(d)
      return
    }
    setPending({ ...d, awaiting: false })
    drag.current = {
      zone: 'draw', x: e.clientX, y: e.clientY, moved: false, drags: dragDraws(tool),
      t0: Date.now(), travel: 0,
    }
    return
  }

  // Taking hold of a drawing. The handle is tested before the line it belongs to:
  // it sits on top of it, it is the smaller target, and reaching for the end of a
  // line means moving that end rather than sliding the whole thing.
  if (showDrawings) {
    const sel = drawings.find((d) => d.id === pickedId)
    const which = sel ? handleAt(sel, x, y, map) : null
    if (sel && which) {
      drag.current = { zone: 'anchor', id: sel.id, which, x: e.clientX, y: e.clientY, moved: false }
      return
    }
    // A selected fib's borders resize it too, after its handles. See edgeAt.
    const edge = sel ? edgeAt(sel, x, y, map) : null
    if (edge) {
      drag.current = {
        zone: 'anchor', id: sel.id, which: edge.which, axis: edge.axis,
        x: e.clientX, y: e.clientY, moved: false,
      }
      return
    }
    const under = pick(drawings, x, y, map)
    if (under) {
      setPickedId(under.id)
      setSelected(false)          // one thing selected at a time, or Delete is a coin toss
      drag.current = {
        zone: 'drawing', id: under.id, orig: under, grab: anchorAt(x, y, false),
        x: e.clientX, y: e.clientY, moved: false,
      }
      return
    }
    if (pickedId) setPickedId(null)
  }

  drag.current = {
    zone: zone(x, y),
    onPosition: overPosition(x, y),
    x: e.clientX,
    y: e.clientY,
    start: view.start,
    count: view.count,
    range: { ...range },
    moved: false,
  }
}

const onMove = (e) => {
  const rect = canvasRef.current.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const d = drag.current

  // The pills first: they sit outside the plot, so nothing below this line is
  // looking for them. Searched backwards, so the one on top of a stack is the
  // one that opens, the same rule the drawings use.
  const over = pillAt(x, y)
  setPdHover(over ? over.key : null)

  if (!d) {
    const z = zone(x, y)
    setCursor({
      x, y, i: toIndex(x), zone: z,
      // The lines count as being in the plot, because they are: the reading
      // in the legend should not blank out because the pointer crossed one on
      // its way somewhere.
      inPlot: (z === 'plot' || z === 'tp' || z === 'sl' || z === 'entry')
        && x >= plot.x && x <= plot.x + plot.w && y >= plot.y,
    })
    // Between the two clicks of a click-move-click, the shape follows the pointer.
    if (pending?.awaiting) setPending((p) => (p ? { ...p, b: anchorAt(x, y) } : p))
    return
  }

  const dx = e.clientX - d.x
  const dy = e.clientY - d.y
  // A press is not a drag until it travels. Browsers emit a mousemove at the same
  // coordinates as the mousedown, and treating that as a pan meant every plain
  // click on the chart panned by zero pixels, which still counted as taking hold
  // of the view, so it turned off follow-the-live-edge and left nothing for a click
  // to mean.
  d.travel = Math.max(d.travel || 0, Math.hypot(dx, dy))
  if (!d.moved && Math.abs(dx) <= DRAG_SLOP && Math.abs(dy) <= DRAG_SLOP) return
  d.moved = true

  if (d.zone === 'split') {
    inFrame('subs', splitHeights(d, e.clientY))
    return
  }
  if (d.zone === 'draw') {
    // Kept on the drag as well as in state. mousemove is not a discrete event, so
    // React is free to hold its render until after the mouseup that ends the drag,
    // and a mouseup reading `pending` from the last render it saw would commit the
    // shape as it stood before the pointer moved. A flick of the wrist is enough.
    d.at = anchorAt(x, y)
    setPending((p) => (p ? { ...p, b: d.at } : p))
    return
  }
  if (d.zone === 'anchor') {
    const cur = drawings.find((k) => k.id === d.id)
    if (cur) {
      const snap = cur.tool === 'avwap' ? true : undefined
      // The drag goes with it, so the whole of it is one step for Ctrl+Z.
      onUpdateDrawing?.(setAnchor(cur, d.which, anchorAt(x, y, snap), d.axis), d)
    }
    return
  }
  if (d.zone === 'drawing') {
    // Measured from the drawing as it was when it was grabbed, not from where it is
    // now. Accumulating a delta per mousemove drifts, and a level that creeps while
    // you carry it across the chart is worse than one you have to place twice.
    const now = anchorAt(x, y, false)
    onUpdateDrawing?.(moveBy(d.orig, now.t - d.grab.t, now.p - d.grab.p), d)
    return
  }
  if (d.zone === 'tp' || d.zone === 'sl') {
    // Carried here rather than written upward on every frame.
    //
    // It used to call setPosition on each mousemove, which went out to the
    // pane, into either the staged plan or a draft merged back over the live
    // position, and came back as a new `position` prop to draw from. That is a
    // long way round for a line that is following a mouse, and it is the only
    // path on this chart where what gets drawn is not what the hand is doing:
    // a level reported as jumping away mid-drag and landing correctly on
    // release is drawn from the far end of that trip, while the release
    // commits toPrice(upY) straight from the pointer and never takes it.
    //
    // So the drag draws from here and the release is the only thing that
    // writes. One value, one path, and what you see while carrying a level is
    // the price that gets sent, which is the whole contract of dragging one.
    setLevelDrag({ which: d.zone, price: toPrice(y - (d.off || 0)) })
    return
  }
  if (d.zone === 'entry') {
    // Wherever the hand is, past its stop or its target too. Let go of there,
    // it is refused and goes back, see moveEntry; held, it is the hand's.
    setEntryDrag(toPrice(y - (d.off || 0)))
    return
  }
  if (d.zone === 'price') {
    // Drag down compresses the price scale, drag up expands it, the same way the
    // wheel over this strip has always behaved. The two used to disagree, which is
    // the sort of thing that reads as the chart being unpredictable rather than as
    // one of them being backwards.
    const factor = Math.exp(dy / PRICE_DRAG_PX)
    const mid = (d.range.lo + d.range.hi) / 2
    const half = ((d.range.hi - d.range.lo) / 2) * factor
    inFrame('price', { lo: mid - half, hi: mid + half })
    return
  }
  if (d.zone === 'time') {
    const factor = Math.exp(-dx / 260)
    const anchor = d.start + d.count            // keep the right edge fixed
    const count = d.count * factor
    inFrame('view', clampView(anchor - count, count))
    return
  }
  // Body drag pans both ways.
  inFrame('view', clampView(d.start - dx / (plot.w / d.count), d.count))

  // Vertical panning takes the price scale out of auto-fit, because the two cannot
  // both be true: auto-fit means "the visible bars decide the range", and dragging
  // means "I decide the range". The threshold is what keeps a horizontal drag from
  // silently switching auto-fit off through a couple of pixels of hand tremor,
  // once it is off, the chart stops re-fitting and the user has to notice why.
  if (!d.vertical && Math.abs(dy) > 3) d.vertical = true
  if (d.vertical) {
    // d.range was captured at mousedown, so it is the auto-fitted range at that
    // moment even when nothing was pinned yet. Dragging down shows higher prices:
    // the content follows the hand, so the window moves the other way.
    const shift = (dy / plot.h) * (d.range.hi - d.range.lo)
    inFrame('price', { lo: d.range.lo + shift, hi: d.range.hi + shift })
  }
}

useEffect(() => {
  if (!menu) return undefined
  const close = () => setMenu(null)
  window.addEventListener('mousedown', close)
  return () => window.removeEventListener('mousedown', close)
}, [menu, setMenu])

// The context menu's own dismiss, which is the one Escape on this chart that
// is about nothing else. The other two are entangled with what is drawn and
// what is selected, and stay where they are.
useEscape(() => setMenu(null), !!menu)

const onContext = (e) => {
  e.preventDefault()
  const rect = canvasRef.current.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  if (x > plot.x + plot.w || y > plot.y + plot.h) return   // the axes are not the chart

  // A target or a stop following the cursor goes to the exchange at the price
  // under it, the way right click sends a short that L has aimed.
  if (aiming) {
    onSendLevelAt?.(aiming.which, toPrice(y))
    setAiming(null)
    return
  }

  // The other half of the mouse entry: left long, right short. The same pairing the
  // buy and sell buttons have, and the one W and S keep for market orders.
  //
  // And, once a plan exists, the click that sends it, whichever side it took:
  // this is the only button that sends, so a long arranged with the left one is
  // finished here too. A plan staged from the menu, which arms nothing, is sent
  // the same way. See planSendButton.
  //
  // Sent on the plan's own side rather than on the short this button chooses
  // with nothing staged. fire refuses the other side of a plan that is already
  // arranged, so asking it for a short would be asking it to do nothing.
  if (arm?.mode === 'limit' || planSendButton(position) === 'right') {
    // The same exception the left button makes. A right click on a staged
    // level restaged the whole order on the other side, which threw away the
    // arrangement the hand was reaching for.
    const z = zone(x, y)
    if (!(position?.staged && (z === 'tp' || z === 'sl'))) {
      onFire?.(position?.staged ? position.side : 'short', 'limit', toPrice(y))
      return
    }
  }

  // Right-click with a tool in hand abandons the drawing rather than opening a
  // menu, which is what it does in every other drawing mode anyone has used.
  if (tool !== 'cursor' || pending) {
    cancelDrawing()
    return
  }

  // A target or a stop added from the gear and not sent yet: right click sends
  // it, the way right click sends a staged order, and Escape throws it away. The
  // menu waits until nothing is waiting to be sent, because while something is,
  // this click has one meaning and it is that one.
  const waiting = addedToSend(position)
  if (waiting) {
    onSendLevels?.(waiting)
    return
  }

  const under = showDrawings ? pick(drawings, x, y, map) : null
  setMenu({
    x, y, price: toPrice(y), drawingId: under?.id || null,
    // Where on the window it was opened, which is where the menu is drawn:
    // fixed to the window, so a chart too short for it does not cut it off.
    cx: e.clientX, cy: e.clientY,
    // Which line it landed on, if any. A target or a stop added from the chart
    // and not sent yet is sent from here, so the menu has to know it was opened
    // on that line rather than near it.
    zone: zone(x, y),
    // Whether the click was on the position itself. The three items that act on
    // it, the two closes and the cancel, are offered from the position rather
    // than from anywhere on the chart, so the menu that can flatten you is the
    // one you opened on the thing it would flatten.
    //
    // The span rather than the lines. A menu is opened by aiming at something
    // once, not by holding a line, and asking for a few pixels of accuracy to
    // reach the only way out of a trade is asking for it at the moment it is
    // least likely to be there. See inOrderSpan.
    onPosition: inOrderSpan(x, y),
  })
}

const onUp = (e) => {
  // Whatever the last move asked for lands now rather than a frame after the
  // release, so letting go leaves the chart exactly where the hand stopped.
  flushFrame()
  const d = drag.current
  drag.current = null
  lastPress.current = { moved: !!d?.moved, held: Date.now() - pressAt.current }
  if (d && canvasRef.current) {
    const rect = canvasRef.current.getBoundingClientRect()
    d.upX = e.clientX - rect.left
    d.upY = e.clientY - rect.top
  }

  // Letting go of a border keeps the heights it was carried to. A press that
  // never moved changes nothing and selects nothing: it was on a border.
  if (d?.zone === 'split') {
    if (d.moved) commitSubs(splitHeights(d, e.clientY))
    else setSubLive(null)
    return
  }

  // Letting go of a level is what sends it.
  //
  // Not every mousemove: dragging a stop across forty pixels is forty
  // prices, and forty amended orders is forty signed requests for one
  // decision. The move is local until the mouse comes up, and then it is an
  // order, which is also why the level is drawn as unsent while it is being
  // carried and solid once the exchange has it.
  if (d && d.zone === 'entry') {
    setEntryDrag(null)
    // From the pointer, the way a target or a stop is committed below, not
    // from the carried price in state. A release that arrives in the same task
    // as the last move reads the state of the render before that move, which
    // on a quick flick is no carried price at all: the entry stayed where it
    // was and the release was read as a tap.
    if (d.moved) {
      const to = toPrice(d.upY - (d.off || 0))
      if (to > 0) onCommitEntry?.(to)
    }
    // A press on the box that went nowhere is what a press on the box always
    // was: it picks the entry and selects the position, see onDown.
    else if (d.box) { setPickedLevel('entry'); setSelected(true) }
    // A press that went nowhere is a click, and it picks the entry the way a
    // click picks either of the other two: the line thickens and its box opens
    // on what a shut box leaves out. This used to return without picking
    // anything, so the entry was the one line on the chart that could not be
    // pointed at, which is the wrong one for that, since it is the line the
    // other two are measured from.
    else { setPickedLevel('entry'); setSelected(false) }
    return
  }

  if (d && (d.zone === 'tp' || d.zone === 'sl')) {
    setLevelDrag(null)
    if (d.moved) onCommitLevel?.(d.zone, toPrice(d.upY - (d.off || 0)))
    // A tap on what an unfilled level is worth opens it to be typed.
    else if (d.sizing) openSizing(d.zone)
    // A tap on its box picks the level and leaves the selection alone, which
    // is what the box did before it could be carried.
    else if (d.box) setPickedLevel(d.zone)
    else {
      // A press on a level that went nowhere is a click on it, and a click
      // picks it: the line thickens, a cross appears at the end of it, and
      // Delete takes that one level off rather than the pair. Picking the
      // level lets go of the position, so the next keystroke has exactly one
      // thing it could mean.
      setPickedLevel(d.zone)
      setSelected(false)
    }
    return
  }

  if (d?.zone === 'draw') {
    // Letting go of the second point finishes the shape, however it was placed.
    if (d.closing) {
      if (pending) commitDrawing({ ...pending, b: d.at || pending.b })
      return
    }
    // A press that travelled is a finished shape, for the tools that draw by
    // dragging. The rectangle does not: it waits for its second click either way.
    // A press that did not travel is the first click of a click-move-click, and it
    // stays live rather than committing something with no size, which could be
    // neither seen nor selected.
    if (drewByDragging(d) && pending && d.drags) {
      commitDrawing({ ...pending, b: d.at || pending.b })
    }
    else setPending((p) => (p ? { ...p, awaiting: true } : p))
    return
  }
  if (d?.zone === 'anchor' || d?.zone === 'drawing') return

  // A click on the live price's tag draws the price across the plot, and a
  // second click takes it away, the same gesture a level's pill answers.
  //
  // On the release and only if the press stayed still, because the tag sits on
  // the price axis and a press there that travels is a stretch of the scale.
  if (d?.zone === 'price' && !d.moved && liveTagAt?.(d.upY ?? -1)) {
    setLivePinned?.((on) => !on)
    return
  }

  // The left button sends nothing.
  //
  // It used to send a staged long, on the release and only if the press had
  // stayed still, which was the second half of a gesture whose second half is
  // now one button for both sides. See planSendButton. What that leaves is a
  // left button that does on a chart with a plan on it exactly what it does on
  // a chart without one: pan it, take hold of a line, pick a level, select an
  // indicator. Everything below is that.

  // A click on a stub hands that order the lines.
  //
  // The stubs were readable and nothing else: the order with the handles was
  // whichever was newest, so the other two could be seen and not worked on,
  // no dragging their stop, no retyping their size, no cross to take them off.
  // Pointing at one already promotes it for as long as you point, which is the
  // gesture saying what it wants to be. A click makes it stay.
  //
  // Before the selection below, and it returns: this click has said which order
  // is being worked on, and it must not also be read as a click on whatever the
  // old one's lines happened to be crossing at that height.
  if (d && !d.moved && onFocusOrder) {
    const stub = restingAt(d.upX ?? -1, d.upY ?? -1)
    if (stub) {
      onFocusOrder(stub.venue_order_id || stub.coid || '')
      setSelected(false)
      setPickedLevel(null)
      return
    }
  }

  // A press that did not turn into a pan is a click. Inside the position it selects
  // it, outside it clears the selection, so getting rid of the delete affordance
  // never needs its own control.
  if (d && !d.moved && d.zone !== 'price' && d.zone !== 'time') {
    setSelected(d.onPosition)
    // A click that landed on a level picks that level; anywhere else lets go
    // of whichever one was picked. Same rule as the position's own selection,
    // one level down.
    setPickedLevel(d.zone === 'tp' || d.zone === 'sl' ? d.zone : null)
    // Deliberately on the release rather than on the press. Taking hold of an
    // indicator when the button went down would mean a pan that happened to start on
    // a moving average selected it instead of panning, and the lines run the width
    // of the chart, so that would be most pans.
    const cx = d.upX ?? -1
    const cy = d.upY ?? -1
    // A name in the legend, the line itself, or anywhere in the pane an
    // indicator owns: three ways of pointing at the same thing, and all three
    // now mean the same thing.
    const named = d.onPosition ? null : legendAt(cx, cy)
    // A name in the legend is always the whole indicator; the chart itself can
    // answer with a part of one, a VWAP band, which comes off on its own.
    const found = named
      ? { key: named.key, part: 'line' }
      : (d.onPosition ? null : indicatorAt(cx, cy))
    const hit = found?.key || null
    setPickedInd(hit)
    if (hit) {
      setPickedId(null)
      // The cross goes beside the name, wherever the click landed. Selecting an
      // indicator and being able to remove it are one gesture rather than two:
      // the double-click that used to be needed is a gesture people try once.
      const row = named || legendRef.current.find((r) => r.key === hit)
      const at = crossSpot(hit, row)
      setCross(at ? { key: hit, part: found.part, ...at } : null)
    } else {
      setCross(null)
    }
  }
}

const onDouble = (e) => {
  // A tap and then a press that dragged or was held is the hand taking hold of
  // something, a fib's border most often, and the drag has already done what it
  // was for. Opening a panel on top of it is answering a question nobody asked.
  if (!pressWasClick(lastPress.current)) return
  const rect = canvasRef.current.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const z = zone(x, y)

  // A target or a stop on an order that has not filled: open what it is
  // worth.
  //
  // The caption already answers a press, but the caption is a few characters
  // at one end of a line running the width of the chart, and the line is what
  // the hand goes to. A double click rather than a single one because a single
  // click on a level is already a gesture, it grabs the level to drag it,
  // and dragging a stop must not feel like it opens a box.
  if (position?.pending && onResize) {
    // The entry is found by where it is rather than by zone(): zone answers
    // "what can be dragged here", and the entry deliberately cannot be. What
    // it can be is retyped.
    const onEntry = position.entry > 0 && Math.abs(y - toY(position.entry)) <= GRAB_PX
    const which = (z === 'tp' || z === 'sl') ? z : (onEntry ? 'entry' : null)
    if (which) {
      e.preventDefault()
      openSizing(which)
      return
    }
  }

  if (z === 'price') { setPriceView(null); return }
  // A border double clicked puts the pane under it back to the height it
  // shipped with, the one height a hand cannot find again exactly.
  if (z === 'split') {
    const i = splitAt(x, y, plot, subRects)
    if (i >= 0) commitSubs({ [subRects[i].key]: null })
    return
  }
  if (z === 'time') { setView(clampView(bars.n - 300, 300)); return }

  // A drawing opens how it is drawn: its colour and its thickness. An anchored
  // VWAP opens the style every anchored VWAP shares, the one its gear sets. The
  // measure has nothing to set, it is coloured by which way it was dragged.
  if (showDrawings) {
    const d = pick(drawings, x, y, map)
    if (d && d.tool !== 'measure') {
      setPickedId(d.id)
      setPickedInd(null)
      setStyling(d.tool === 'avwap'
        ? { kind: 'ind', key: 'avwap' }
        : { kind: 'draw', id: d.id })
      return
    }
  }

  // A name on the legend is the indicator, and so is its line and anywhere in its
  // own pane: double-clicking any of them puts up a cross beside the name and opens
  // its settings, the panel its gear in the indicators dialog opens. It offers
  // rather than removes: this is the same gesture that resets both axes, and a
  // chart that dropped a line to a double-click that landed a few pixels off
  // would teach you to stop using the gesture anywhere on it.
  if (overPosition(x, y)) return
  const named = legendAt(x, y)
  const key = named?.key || indicatorAt(x, y)?.key
  if (!key) return
  const row = named || legendRef.current.find((r) => r.key === key)
  const at = row ? crossSpot(key, row) : null
  if (at) setCross({ key, part: 'line', ...at })
  // The line thickens with it, which is what says the cross belongs to that one and
  // not to the name next to it.
  setPickedInd(key)
  setPickedId(null)
  setStyling({ kind: 'ind', key })
}

  return { onDown, onMove, onUp, onDouble, onContext }
}

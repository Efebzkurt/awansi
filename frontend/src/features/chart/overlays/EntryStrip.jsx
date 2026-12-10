import { useLayoutEffect, useRef } from 'react'
import { fmt } from '../../../shared/lib/format.js'
import { clamp } from '../engine/geometry.js'
import { useIsPhone } from '../../../shared/lib/phone.js'

// Armed entry.
// The strip sits at the price the order would actually get: the
// crosshair for a limit, the live price for a market. Putting a market
// button where the pointer happens to be would show a fill price that
// is not the one you would receive, which is the one thing this overlay
// exists to tell you.
//
// A staged plan has to say how to send what has been arranged whether or
// not anything is armed: a plan staged from the right-click menu arranges
// an order without ever arming anything, and once drew three lines on the
// chart and nothing anywhere telling you what to do with them. So a staged
// plan brings the strip up whether or not anything is armed: what put the
// plan there does not change what sends it.

// The space between the entry's box, or the last button beside it, and a
// staged plan's strip. The same hairline gap the cross and the gear keep from
// the box, see CROSS_GAP in paint/position.js.
const STRIP_GAP = 3

/**
 * Where the entry's box ends, past the cross and the gear that sit beside it,
 * from the slots the paint measured (levelCrossAt in Chart.jsx). Null before
 * the first paint has measured it, and when the box is not drawn because the
 * entry is off the chart.
 */
export function entryBoxEnd(slots) {
  const ends = ['entry-box', 'entry', 'entry-gear']
    .map((k) => slots?.[k])
    .filter(Boolean)
    .map((s) => s.x + s.w)
  return slots?.['entry-box'] && ends.length ? Math.max(...ends) : null
}

export default function EntryStrip({
  arm, position, entryDrag, live, cursor, toPrice, toY, plot, priceDp, onFire, boxEnd,
}) {
  // A limit takes the crosshair, but the pointer is not always on the
  // chart when the key goes down. Falling back to the live price keeps
  // the arm visible, so arming L never looks like nothing happened.
  // Once a plan is staged the price is the plan's, not the pointer's.
  //
  // The next click sends what was arranged; it does not re-aim it. A strip
  // that went on tracking the crosshair was quoting a price the click
  // would not use, which is the one number on it that has to be true.
  const staged = position?.staged ? position : null
  // Which strip to draw. With nothing armed it is the plan itself that
  // says: a staged market order is the one the ticket marked `market`,
  // and everything else waits at a price.
  const mode = arm?.mode || (staged?.kind === 'market' ? 'market' : 'limit')
  //
  // While the entry is being carried, the plan's price is where the hand has
  // it, the rule the line itself is painted under. The strip read the plan
  // as last let go of, so the line moved and the sentence on it stayed
  // behind until the release.
  const carried = entryDrag > 0 && staged?.pending ? entryDrag : 0
  const px = staged ? (carried || staged.entry)
    : (mode === 'market'
      ? live?.snap?.price
      : (cursor ? toPrice(cursor.y) : live?.snap?.price))
  const y = isFinite(px) ? clamp(toY(px), plot.y + 14, plot.y + plot.h - 14) : NaN

  // The line on a whole device pixel, one device pixel thick.
  //
  // `y` is wherever the pointer is, a fraction of a pixel more often than not,
  // and the chart itself starts at a fraction of one on a scaled display. A
  // 1px rule at a fractional height, on a screen at 125% where 1px is 1.25
  // device pixels, came out as one crisp row at some prices and smeared across
  // two at others, so the line looked brighter or bolder as it moved. Set
  // after layout because the offset of the chart on the page is what decides
  // which device pixel a height lands on, and only layout knows it.
  const ref = useRef(null)
  const phone = useIsPhone()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !isFinite(y)) return
    const dpr = window.devicePixelRatio || 1
    const base = el.offsetParent?.getBoundingClientRect().top ?? 0
    el.style.top = `${Math.round((base + y) * dpr) / dpr - base}px`
    el.style.setProperty('--hair', `${1 / dpr}px`)
  })
  if (!isFinite(y)) return null

  // On the desk a staged plan's strip says what sends it, on the entry line
  // just to the right of the entry's own box and the buttons beside it.
  //
  // It started from the left edge of the plot once, which is where the box
  // starts too, and the two were drawn over each other at one height. The keys
  // were tried inside the box and read worse, a sentence in dark ink on a white
  // block, and above it it read as detached from the line it is about. So it
  // keeps its own dark box and follows the white one along the line. The box's
  // width changes with the figure in it, so where it ends is measured by the
  // paint rather than worked out here; until that has happened, or while the
  // box is off the chart and not drawn, there is nothing to sit beside and the
  // strip waits.
  //
  // Escape is not mentioned. It still discards, see useArmedEntry, but the
  // sentence is about the one thing to do next, and the box's own cross is
  // the way to throw a plan away that the chart shows.
  if (staged && !phone) {
    if (!(boxEnd > 0)) return null
    const tone = staged.side === 'short' ? 'down' : 'up'
    return (
      <div
        ref={ref}
        className={`arm arm-${mode} arm-staged`}
        style={{ paddingLeft: `${boxEnd + STRIP_GAP}px` }}
      >
        <span className="arm-click">
          {/* The key of its side sends a market plan and a right click sends a
              limit one; either way the lines are there to be dragged first. */}
          <b className={tone}>
            {mode === 'market' ? (staged.side === 'short' ? 'S' : 'W') : 'right click'}
          </b> send
          <em>·</em>
          <b className="dim">drag</b> the lines
        </span>
      </div>
    )
  }

  // On a phone there is no strip while a plan is drawn. It said nothing about
  // buttons the hand does not have and carried none: Send and Discard are in
  // the bar under the chart, where Long and Short were pressed, see
  // PhoneDesk's TradeBar. What it did say, drag the lines, sat over the very
  // lines it meant, on a screen with no room to spare.
  if (phone && staged) return null

  // A limit is fired with the mouse, so the strip carries no buttons, it
  // could not. The line tracks the crosshair, which means a button on it would
  // sit under the pointer more often than not and swallow the very click it was
  // advertising. Here it says what the two buttons of the mouse now do, and the
  // chart underneath keeps every click.
  if (mode === 'limit') {
    // What the two buttons do before the first click: they pick a side. After
    // it the plan is staged and the strip above says what sends it.
    return (
      <div
        className="arm arm-limit"
        ref={ref}
        style={{ '--arm-end': `${plot.x + plot.w}px` }}
      >
        {/* No price on this strip. The crosshair's tag on the price axis is
            already saying it, at the same height, and a second copy at the
            other end of the line was one more box to read. Once a plan is
            staged the entry's own line carries it. */}
        <span className="arm-click">
          <b className="up">left click</b> long
          <em>·</em>
          <b className="down">right click</b> short
        </span>
      </div>
    )
  }

  // Market keeps its buttons: it fires from the keyboard, and a hand already on
  // the mouse needs something to press.
  return (
    <div ref={ref} className="arm arm-market">
      <button className="arm-btn long" onMouseDown={(e) => { e.stopPropagation(); onFire?.('long', 'market', px) }}>
        <kbd>W</kbd> long
      </button>
      <span className="arm-px">MKT {fmt(px, priceDp)}</span>
      <button className="arm-btn short" onMouseDown={(e) => { e.stopPropagation(); onFire?.('short', 'market', px) }}>
        <kbd>S</kbd> short
      </button>
    </div>
  )
}

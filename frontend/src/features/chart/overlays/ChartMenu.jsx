import { useLayoutEffect, useRef, useState } from 'react'
import { fmt } from '../../../shared/lib/format.js'
import { ENTRY_ITEMS, entryItemClass } from '../../../shared/lib/menu.js'
import { belowOrAbove, fit } from '../../../shared/lib/place.js'

/**
 * Where the menu goes on the window: hung from the point it was opened at
 * when there is room under it, lifted over the point when there is room
 * there instead, and kept inside the window either way. Fixed to the window
 * rather than placed in the chart, because a chart is often shorter than the
 * menu: opened low on the top chart of two, its last items were cut off at
 * the chart's edge, and those are the closes.
 */
export function menuPlace(cx, cy, w, h, winW, winH) {
  return { left: fit(cx, w, winW), top: belowOrAbove(cy, cy, h, winH, 0) }
}

// The right-click menu: the four ways in at the price it was opened at, and
// what can be done to the line it was opened on. levelItems is the gear list,
// drawn by the chart because it is the chart that knows the levels.
export default function ChartMenu({
  menu, setMenu, priceDp, position, levelItems,
  onFire, onFlatten, onCancelOrder, onDiscardPosition, onRemoveDrawing,
}) {
  // Placed once it can be measured, before it is painted.
  const ref = useRef(null)
  const [at, setAt] = useState({ left: menu.cx, top: menu.cy })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setAt(menuPlace(menu.cx, menu.cy, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight))
  }, [menu.cx, menu.cy])

  return (
    <div
      ref={ref}
      className="ctx pop-surface"
      style={at}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="ctx-px">{fmt(menu.price, priceDp)}</div>
      {/* Both ways in, on each side, rather than one of them unnamed.
          "Long Here" was a limit and never said so: "here" is a price, and
          on a menu opened at a price the reader has every reason to read
          it as the only kind of entry on offer. Four items, two words each,
          and the kind of order is the first word because that is the part
          that differs.

          A limit takes the price the menu was opened at, which is what
          "here" meant. A market has no price to take, so it is left off
          and the plan draws at the live one, exactly as M then W does: what
          fills at the market is whatever the market is when it goes, and a
          plan drawn at a price from a right-click a moment ago would be a
          line nobody could arrange anything against.

          Neither sends. These arrange, like every other first click here,
          and the second one sends. */}
      {ENTRY_ITEMS.map(({ kind, side, label }) => (
        <button
          key={label}
          className={entryItemClass(kind, side)}
          onMouseDown={() => {
            onFire?.(side, kind, kind === 'limit' ? menu.price : undefined)
            setMenu(null)
          }}
        >
          {label}
        </button>
      ))}
      {/* A target or a stop from the line itself, the same list the gear on
          the entry opens. Drawn, not sent. */}
      {position && !position.staged && menu.onPosition && levelItems(() => setMenu(null))}
      {/* Only on a position. An entry that has not filled is not something
          that can be closed, nothing traded, so there is no side to sell
          back, and offering it here was the menu describing the line
          rather than what the line is. flattenSymbol has always known the
          difference and quietly cancelled instead, which is the worse half
          of the fault: the item did a thing the other item below it says
          it does, under a name for a third thing. Cancel Order is the
          only action a resting entry has, and it is already there. */}
      {position && !position.pending && menu.onPosition && (
        <>
          {/* Limit first and market second, in the order they cost, and the
              same order and the same two words the blotter's exit uses. One
              position has one way out and it should not be a different
              question depending on which panel you reached for.

              Whole, not a share. The blotter has a box for a fraction
              because a row of figures has room to explain one; a menu that
              opens under the pointer does not, and a partial close is a
              decision worth the trip to the panel that can state it. */}
          <button
            className="ctx-item plain"
            onMouseDown={() => { onFlatten?.('limit'); setMenu(null) }}
          >
            Close at Limit
          </button>
          <button
            className="ctx-item flat"
            onMouseDown={() => { onFlatten?.('market'); setMenu(null) }}
          >
            Close at Market
          </button>
        </>
      )}
      {/* On the order, like the two above it. This had no test at all, so
          a right-click on an empty corner of the chart offered to cancel an
          order resting somewhere off screen, the one item in this menu
          that sends an instruction to an exchange, on a click that was not
          aimed at anything. */}
      {position && menu.onPosition && (position.pending && onCancelOrder ? (
        <button
          className="ctx-item plain"
          onMouseDown={() => { onCancelOrder(); setMenu(null) }}
        >
          Cancel Order
        </button>
      ) : (position.tp > 0 || position.sl > 0) && (
        /* What it does: the TP and SL come off, and the position stays. It
           said Discard Position, which it never did. */
        <button
          className="ctx-item plain"
          onMouseDown={() => { onDiscardPosition?.(); setMenu(null) }}
        >
          Remove TP/SL
        </button>
      ))}
      {menu.drawingId && (
        <button
          className="ctx-item plain"
          onMouseDown={() => { onRemoveDrawing?.(menu.drawingId); setMenu(null) }}
        >
          Remove Drawing
        </button>
      )}
    </div>
  )
}

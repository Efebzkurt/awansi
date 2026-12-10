import { clamp } from '../engine/geometry.js'

// The strips that say what sends a target or a stop and what lets go of it.
export default function LevelHints({ arm, aiming, cursor, position, plot, toY }) {
  return (
    <>
      {/* A target or a stop added from the gear and not sent: the strip a staged
          order gets, at the end of the entry line, saying what sends it and
          what throws it away. Not while anything is armed, which has its own
          strip and its own meaning for the right button. */}
      {/* The level being aimed, on the line that follows the cursor: what sends
          it and what lets go of it, at the right-hand end of the line. No price
          box on the left, where the level's own box already says what it is
          worth, and the axis tag says where it is. */}
      {aiming && cursor?.inPlot && (
        <div
          className="arm arm-limit arm-level"
          style={{ top: clamp(cursor.y, plot.y + 14, plot.y + plot.h - 14) }}
        >
          <span className="arm-click">
            <b className={aiming.which === 'tp' ? 'up' : 'down'}>right click</b> send
            <em>{String.fromCharCode(183)}</em>
            <b className="dim">Esc</b> cancel
          </span>
        </div>
      )}
      {!arm && !aiming && position && !position.staged && (position.tpAdded || position.slAdded)
        && position.entry > 0 && (
        <div
          className="arm arm-limit arm-staged"
          style={{ top: clamp(toY(position.entry), plot.y + 14, plot.y + plot.h - 14) }}
        >
          <span className="arm-click">
            <b>right click</b> send
            <em>{String.fromCharCode(183)}</em>
            <b className="dim">drag</b> the lines
            <em>{String.fromCharCode(183)}</em>
            <b className="dim">Esc</b> discard
          </span>
        </div>
      )}
    </>
  )
}

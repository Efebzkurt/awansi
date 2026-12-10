import { createPortal } from 'react-dom'
import { Icon } from '../../shared/ui/Icons.jsx'
import { WIDGETS, floorOf } from './dock.js'

/**
 * What the pointer is carrying, and where it would land.
 *
 * A widget being moved carries itself (see useDockPlacement), so all that is
 * drawn for it here is the empty place it will settle into. A new one follows
 * the pointer as a small card of itself, and the row makes room for it where
 * it would go, see DockGhost. Over another widget's body either one would join
 * that one's column, above or below it, so the half it would take is outlined
 * instead, saying so; in the seam between two widgets of a column, the seam
 * is, saying between. Drawn on the body so a widget's own clipping cannot cut
 * them off, and never in the way of the pointer.
 */
export default function DockPlacer({ session }) {
  if (!session?.started) return null
  const w = WIDGETS[session.id]
  if (!w) return null
  const stack = session.stack && (
    <div
      className="dock-stack"
      style={{
        left: session.stack.rect.left, top: session.stack.rect.top,
        width: session.stack.rect.width, height: session.stack.rect.height,
      }}
    >
      <span className="dock-stack-say">
        {session.stack.between
          ? `Between ${session.stack.title} and ${session.stack.between}`
          : `${session.stack.where === 'above' ? 'Above' : 'Below'} ${session.stack.title}`}
      </span>
    </div>
  )
  if (session.mode === 'move') {
    const s = session.slot
    if (!s && !stack) return null
    return createPortal(
      <>
        {s && <div className="dock-slot" style={{ left: s.left, top: s.top, width: s.width, height: s.height }} />}
        {stack}
      </>,
      document.body,
    )
  }
  return createPortal(
    <>
      {stack}
      <div className="dock-preview" style={{ left: session.x, top: session.y }}>
        <div className="dock-preview-tab">{w.title}</div>
        <div className="dock-preview-body">
          <Icon id={w.icon} size={22} />
        </div>
      </div>
    </>,
    document.body,
  )
}

/**
 * The place a new widget would land in, held open in the row at the gap under
 * the pointer: as wide as the widget will be, and no narrower than its floor,
 * so the widgets either side give way exactly as they will once it is there.
 * Only while the pointer is on the row, see useDockPlacement. Faint while the
 * pointer is over another widget's middle, which means that one's column: the
 * place is kept so the row does not move under the pointer, and it is not
 * where the widget will go.
 *
 * @param {{ id: string, width?: number, idle?: boolean }} props `width` is the
 *   widget's own, the one it was last dragged to, or its first
 */
export function DockGhost({ id, width, idle = false }) {
  const w = WIDGETS[id]
  if (!w) return null
  const px = width ?? w.width?.initial
  return (
    <div
      className={`dock-ghost${idle ? ' is-idle' : ''}`}
      aria-hidden="true"
      style={{ width: px ? `${px}px` : undefined, minWidth: `${floorOf(id)}px` }}
    >
      <div className="dock-ghost-tab">{w.title}</div>
      <div className="dock-ghost-body">
        <Icon id={w.icon} size={22} />
      </div>
    </div>
  )
}

import { useCallback, useState } from 'react'
import Scrim from '../../shared/ui/Scrim.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'
import { useEscape } from '../../shared/lib/dismiss.js'
import { ADDABLE, WIDGETS, dockIds, stackable } from './dock.js'
import WidgetPreview from './WidgetPreview.jsx'

/**
 * The header's way to put a widget on the desk: the widget hub.
 *
 * Pressed, the desk dims and a column of cards comes in from the right edge,
 * one per widget that can be added, each with its name and a picture of it.
 * A widget is easier to choose by what it looks like than by a word in a
 * menu, and the hub has room for that where a drop-down under the button did
 * not.
 *
 * Choosing a card does not drop the widget anywhere. The hub closes and the
 * widget rides on the pointer, and the click after that is where it goes:
 * left of the book, between the chart and the book, wherever the line shows.
 * A widget already on the desk keeps its card and says so, since one of each
 * is all there is for now. One there is no room for as a column of its own,
 * with every widget at its narrowest, says so too: the chart is what a wider
 * row would cost. It can still go in under or over a widget already there,
 * where there is one to share a column with, and the card says that instead.
 * `roomFor(id)` says which fit, asked as the hub opens. With no account (a
 * daemon on --auth=none), pressing the button says why instead.
 */
export default function AddWidget({ dock, onPick, roomFor = () => true, locked = false, onLocked }) {
  const onDesk = dockIds(dock)
  const canStack = onDesk.some(stackable)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  useEscape(close, open)

  return (
    <div className="add-widget">
      {/* Said in words beside its glyph: the glyph alone was a square of
          squares nobody read as "put a widget on the desk". */}
      <button
        type="button"
        className={`line-btn add-widget-btn${open ? ' on' : ''}`}
        // With no account the button stays, and says what it takes: a control
        // that is missing teaches nothing about how to have it.
        onClick={() => (locked ? onLocked?.() : setOpen((o) => !o))}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Icon id="widgets" size={14} />
        Add Widget
      </button>
      {open && (
        <Scrim tone="deep" className="hub-scrim" onClose={close}>
          {/* No close button: Escape, or a click on the dimmed desk, puts it
              away, and so does choosing a card. */}
          <div className="hub" role="dialog" aria-label="Add a widget">
            <ul className="hub-cards">
              {ADDABLE.map((id) => {
                const w = WIDGETS[id]
                const here = onDesk.includes(id)
                const full = !here && !roomFor(id)
                // No room for a column, but a widget to share one with.
                const inCol = full && canStack
                const shut = here || (full && !inCol)
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className="hub-card"
                      disabled={shut}
                      aria-label={here ? `${w.title}, on screen` : inCol ? `Add ${w.title} in a column`
                        : full ? `${w.title}, no room` : `Add ${w.title}`}
                      onClick={(e) => { setOpen(false); onPick(id, e) }}
                    >
                      {here && <span className="hub-here">On screen</span>}
                      {full && !inCol && <span className="hub-here">No room</span>}
                      {inCol && <span className="hub-here">In a column</span>}
                      {!shut && !inCol && <span className="hub-plus" aria-hidden="true"><Icon id="plus" size={14} /></span>}
                      <span className="hub-title">{w.title}</span>
                      <WidgetPreview id={id} />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </Scrim>
      )}
    </div>
  )
}

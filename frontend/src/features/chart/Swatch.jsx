import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useClickOutside } from '../../shared/lib/dismiss.js'
import { besideBox } from '../../shared/lib/place.js'
import { SWATCHES } from './lib/palette.js'
import {
  addCustomColour, alphaPercent, customColours, fullCustom, removeCustomColour, splitAlpha,
  subscribeCustom, withAlpha,
} from './lib/colour.js'
import ColourPicker from './ColourPicker.jsx'
import HexField from '../../shared/ui/HexField.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'

// A see-through colour drawn over squares, so a chip at 30% reads as 30% and
// not as a darker shade of the same colour.
const CHECKS = 'repeating-conic-gradient(#8a8f98 0 25%, #c9ccd2 0 50%) 0 0 / 8px 8px'
const chip = (c) => ({ background: `linear-gradient(${c}, ${c}), ${CHECKS}` })

/**
 * A colour and its name, opening this terminal's own grid.
 *
 * It used to open the operating system's colour dialog, which was one line of
 * code and the wrong instrument: sixteen million colours offered for a chart
 * that reads in about a dozen, in a dialog that looks different on every
 * machine. The grid is in lib/palette, and every colour in it is one that works
 * on this ground.
 *
 * The grid opens under the row rather than floating over it. The panel scrolls,
 * and a popover inside a scrolling panel is a popover that gets clipped or left
 * behind by the thing it is attached to.
 *
 * `locked` is a colour that is not the reader's to change, a theme they did
 * not make: pressing it copies the colour instead of opening the grid, so it
 * can be taken into a theme of their own.
 */
export default function Swatch({ label, hint, value, onChange, tip, alpha = true, locked = false }) {
  const [open, setOpen] = useState(false)
  // A moment of "Copied" where the hex was, after a locked swatch is pressed.
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const t = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(t)
  }, [copied])
  useEffect(() => { if (locked) setOpen(false) }, [locked])
  const [adding, setAdding] = useState(false)
  // The pen lit: a press on an added colour removes it. See the custom row.
  const [removing, setRemoving] = useState(false)
  const gridRef = useRef(null)
  const rowRef = useRef(null)
  const custom = useSyncExternalStore(subscribeCustom, customColours)
  // Off with the grid, and once there is nothing left to remove.
  useEffect(() => { if (!open || custom.length === 0) setRemoving(false) }, [open, custom.length])
  // The swatch is marked by its colour alone: the same green at half strength
  // is still the green that was picked.
  const { hex: here, alpha: opacity } = splitAlpha(String(value || ''))
  const pct = alphaPercent(value)
  // Picking a colour keeps the opacity already set, so choosing a strength and
  // then trying colours at it is one decision, not one per colour.
  const pick = (hex) => onChange(alpha ? withAlpha(hex, opacity) : hex)

  // Where the grid goes: beside the panel, in window coordinates.
  //
  // It used to sit in the flow under its row, which made opening a colour push
  // every row below it down; on a panel already taller than what is left of
  // the window, the whole thing shifted to make room, so the line being edited
  // slid out from under the pointer that had just clicked it.
  //
  // Fixed rather than absolute, and measured here rather than left to CSS. The
  // theme panel scrolls (overflow: auto), and an absolutely placed child that
  // reaches past its right edge does not escape it: it extends the scrollable
  // width, and the panel scrolls sideways to reveal what was meant to float over
  // the chart. Tip.jsx hit this first and says the same thing.
  const [at, setAt] = useState(null)
  useLayoutEffect(() => {
    if (!open || !rowRef.current) { setAt(null); return }
    const row = rowRef.current.getBoundingClientRect()
    // Off the panel's edge, not the row's: the row scrolls with the panel and
    // the panel is what the grid has to clear.
    // Either host it can be in: the theme panel, or the chart colours
  // dialog, which does not scroll sideways but is
  // still the edge the grid has to clear.
  const host = rowRef.current.closest('.ind-set-menu, .float-panel, .dlg')
    const box = host ? host.getBoundingClientRect() : row
    const grid = gridRef.current?.getBoundingClientRect()
    const h = grid?.height || 0
    // Centred on its row, then pushed back inside the window if that would hang
    // it off the top or the bottom.
    const mid = row.top + row.height / 2
    const top = h > 0
      ? Math.min(Math.max(mid - h / 2, 8), Math.max(8, window.innerHeight - h - 8))
      : mid
    const left = besideBox(box.left, box.right, grid?.width || 0, window.innerWidth, 10)
    setAt({ left: Math.round(left), top: Math.round(top) })
  }, [open])

  // The picker opens beside the grid, top edges level, and is measured the same
  // way the grid is, for the same reason.
  const [pickAt, setPickAt] = useState(null)
  useLayoutEffect(() => {
    if (!adding || !gridRef.current) { setPickAt(null); return }
    const g = gridRef.current.getBoundingClientRect()
    const p = gridRef.current.querySelector('.cp-picker')?.getBoundingClientRect()
    const w = p?.width || 0
    const h = p?.height || 0
    const top = Math.min(g.top, Math.max(8, window.innerHeight - h - 8))
    setPickAt({ left: Math.round(besideBox(g.left, g.right, w, window.innerWidth)), top: Math.round(top) })
  }, [adding, at])

  useEffect(() => { if (!open) setAdding(false) }, [open])

  // Close on a click anywhere else, and on Escape.
  //
  // Without this the only ways out were picking a colour or finding the row
  // again, so a grid opened by accident stayed open, and opening a second row's
  // grid left the first one standing under it. Both listeners are on the
  // document because the click that should dismiss a menu is by definition one
  // the menu never sees, the same pattern every other menu here uses.
  useClickOutside(rowRef, () => setOpen(false), open)

  // Escape stays hand-rolled here, and is the reason useEscape does not fit: it
  // runs in the capture phase and stops the event, so Escape closes the colour
  // grid rather than the whole panel behind it. Backing out of a colour is not
  // backing out of the rail.
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      // One layer at a time: the picker, the pen, then the grid.
      if (adding) setAdding(false)
      else if (removing) setRemoving(false)
      else setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open, adding, removing])

  const shown = (here || String(value)).toUpperCase()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown)
      setCopied(true)
    } catch {
      /* no clipboard on this origin, or the user said no; the hex is on screen */
    }
  }

  return (
    <div className={`cp-row ${open ? 'on' : ''}${locked ? ' locked' : ''}`} ref={rowRef}>
      <button
        className="cp-line"
        onClick={locked ? copy : () => setOpen((o) => !o)}
        aria-expanded={locked ? undefined : open}
        aria-label={locked ? `Copy ${label} colour, ${shown}` : undefined}
        {...tip(locked ? 'Click to copy. Make a custom theme to change it' : hint)}
      >
        <span className="cp-chip" style={chip(value)} />
        <span className="cp-name">{label}</span>
        <code className="cp-hex">
          {copied ? 'Copied' : shown}
          {!copied && pct < 100 && <span className="cp-pct">{pct}%</span>}
        </code>
      </button>

      {open && (
        <div
          className="cp-grid pop-surface pop-raised"
          ref={gridRef}
          role="group"
          aria-label={`${label} colour`}
          // Hidden for the one frame before it has been measured, rather than
          // drawn at the wrong place and moved.
          style={at ? { left: `${at.left}px`, top: `${at.top}px` } : { visibility: 'hidden' }}
        >
          {SWATCHES.map((row) => (
            <div className="cp-grid-row" key={row[0]}>
              {row.map((hex) => (
                <button
                  key={hex}
                  className={`cp-swatch ${hex === here ? 'on' : ''}`}
                  style={{ background: hex }}
                  aria-label={hex}
                  aria-pressed={hex === here}
                  onClick={() => { pick(hex); setOpen(false) }}
                />
              ))}
            </div>
          ))}

          {/* Colours somebody added, then the way to add one and the pen that
              takes them out. The same list in every picker, see lib/colour.js.
              With the pen lit a press on one of them removes it rather than
              picking it, each marked with a cross to say so: a mode that has
              to be turned on, so a colour is never lost to a press meant to
              pick it. It was a right-click, which a phone does not have and
              nobody found. */}
          <div className={`cp-grid-row cp-custom${removing ? ' removing' : ''}`}>
            {custom.map((hex) => (
              <button
                key={hex}
                className={`cp-swatch ${!removing && hex === here ? 'on' : ''}`}
                style={{ background: hex }}
                aria-label={removing ? `Remove ${hex}` : hex}
                aria-pressed={removing ? undefined : hex === here}
                onClick={() => {
                  if (removing) { removeCustomColour(hex); return }
                  pick(hex); setOpen(false)
                }}
              >
                {removing && <Icon id="close" size={10} stroke={2.5} />}
              </button>
            ))}
            {/* Only while there is room, and not while removing. Eight fills
                the row, and a ninth would have to push one out; remove one
                to make space and this comes back. */}
            {!fullCustom(custom) && !removing && (
              <button
                className={`cp-swatch cp-add ${adding ? 'on' : ''}`}
                onClick={() => setAdding((a) => !a)}
                aria-label="add a colour"
                aria-expanded={adding}
                {...tip('Add a colour')}
              >
                +
              </button>
            )}
            {custom.length > 0 && (
              <button
                className={`cp-swatch cp-add cp-edit ${removing ? 'on' : ''}`}
                onClick={() => { setAdding(false); setRemoving((r) => !r) }}
                aria-label={removing ? 'Done removing colours' : 'Remove colours'}
                aria-pressed={removing}
                {...tip(removing ? 'Done' : 'Remove colours')}
              >
                <Icon id="pencil" size={11} />
              </button>
            )}
          </div>

          {/* A colour somebody already has the code for, a house colour or one
              copied from another platform, typed rather than hunted for. It
              is used as it is typed, at the opacity already set, and is not
              added to the row above: that is the plus's, for colours to keep. */}
          <div className="cp-code">
            <HexField
              className="cp-code-in"
              value={here}
              onColour={pick}
              onEnter={() => setOpen(false)}
              label={`${label} colour code`}
            />
          </div>

          {alpha && (
            <div className="cp-opacity">
              <div className="cp-opacity-head">
                <span>Opacity</span>
                <code>{pct}%</code>
              </div>
              <input
                className="cp-opacity-range"
                type="range"
                min={0}
                max={100}
                step={1}
                value={pct}
                style={{
                  background: `linear-gradient(to right, ${withAlpha(here, 0)}, ${here}), ${CHECKS}`,
                }}
                onChange={(e) => onChange(withAlpha(here, Number(e.target.value) / 100))}
                aria-label={`${label} opacity`}
              />
            </div>
          )}

          {adding && (
            <ColourPicker
              start={here}
              at={pickAt}
              tip={tip}
              onCancel={() => setAdding(false)}
              onOk={(hex) => {
                addCustomColour(hex)
                pick(hex)
                setAdding(false)
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}

import { useRef, useState } from 'react'
import { Icon } from '../../shared/ui/Icons.jsx'
import { hexToHsv, hsvToHex, parseTyped } from './lib/colour.js'
import HexField from '../../shared/ui/HexField.jsx'

/**
 * Any colour at all, for the swatch grid's plus.
 *
 * The grid is the colours that work on this ground, and it stays the first
 * thing offered. This is for the one it does not have: a house colour, the
 * shade another platform draws a line in. Ours rather than the operating
 * system's dialog for the reasons Swatch.jsx gives, and small, because it opens
 * beside a grid that is already floating over the chart.
 *
 * A square of saturation against value under a strip of hue, a field for the
 * hex if you already know it, and nothing is kept until OK: dragging through
 * colours to find one should not leave each of them behind in the list.
 */
// Whether this browser can read a colour off the screen. Chrome and Edge can;
// Firefox and Safari cannot yet, and there the button is left out rather than
// offered and refused.
const canSample = () => typeof window !== 'undefined' && typeof window.EyeDropper === 'function'

export default function ColourPicker({ start, at, onOk, onCancel, tip }) {
  const [hsv, setHsv] = useState(() => hexToHsv(start || '#ffffff'))
  const hex = hsvToHex(hsv)
  // Whether the code field holds a colour, which OK will not take otherwise.
  const [valid, setValid] = useState(true)

  const square = useRef(null)
  const strip = useRef(null)

  // One drag handler for both: capture the pointer so a drag that leaves the
  // box still steers it, and read the position as a fraction of the box.
  const drag = (ref, apply) => (e) => {
    const el = ref.current
    if (!el) return
    el.setPointerCapture?.(e.pointerId)
    const at = (ev) => {
      const r = el.getBoundingClientRect()
      const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width))
      const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))
      apply(x, y)
    }
    at(e)
    const move = (ev) => at(ev)
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const onSquare = drag(square, (x, y) => setHsv((c) => ({ ...c, s: x, v: 1 - y })))
  const onStrip = drag(strip, (x) => setHsv((c) => ({ ...c, h: Math.min(359.9, x * 360) })))

  // The colour of whatever pixel is clicked next, anywhere on the screen: a
  // line on this chart, a candle, another app's house colour. The browser draws
  // its own magnifier and hands back one hex. Escape backs out of it, which it
  // reports as a rejection, and that leaves the picker as it was.
  const sample = async () => {
    try {
      const { sRGBHex } = await new window.EyeDropper().open()
      const c = parseTyped(sRGBHex)
      if (!c) return
      setHsv(hexToHsv(c))
    } catch {
      // Backed out of, or refused. Nothing to change.
    }
  }

  const bad = !valid
  const ok = () => { if (!bad) onOk(hex) }

  return (
    <div
      className="cp-picker pop-surface pop-raised"
      role="dialog"
      aria-label="add a colour"
      style={at ? { left: `${at.left}px`, top: `${at.top}px` } : { visibility: 'hidden' }}
    >
      <div
        className="cp-sv"
        ref={square}
        onPointerDown={onSquare}
        style={{ backgroundColor: hsvToHex({ h: hsv.h, s: 1, v: 1 }) }}
        aria-label="saturation and brightness"
      >
        <i className="cp-sv-knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div className="cp-hue" ref={strip} onPointerDown={onStrip} aria-label="hue">
        <i className="cp-hue-knob" style={{ left: `${(hsv.h / 360) * 100}%` }} />
      </div>
      <div className="cp-picker-row">
        <span className="cp-chip" style={{ background: hex }} />
        <HexField
          className="cp-hex-in"
          value={hex}
          onColour={(c) => setHsv(hexToHsv(c))}
          onEnter={ok}
          onValid={setValid}
        />
        {canSample() && (
          <button
            className="cp-drop"
            onClick={sample}
            aria-label="pick a colour from the screen"
            {...(tip?.('Pick a colour from anywhere on the screen') || {})}
          >
            <Icon id="eyedropper" size={14} />
          </button>
        )}
      </div>
      <div className="cp-picker-row cp-picker-acts">
        <button className="cp-btn" onClick={onCancel}>Cancel</button>
        <button className="cp-btn cp-btn-ok" onClick={ok} disabled={bad}>OK</button>
      </div>
    </div>
  )
}

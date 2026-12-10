import { useLayoutEffect, useRef, useState } from 'react'
import { useClickOutside } from '../../shared/lib/dismiss.js'
import { besideBox, fit } from '../../shared/lib/place.js'

// The three weights a line can be drawn at.
//
// Three rather than a number. What anybody is choosing is how much a line stands
// out against the candles, which is a choice between a few weights; a field that
// takes 2.37 offers precision nobody can see, and a typed number has to be
// pictured before it can be judged. These are seen.
//
// Each line's own default is the thinnest, so nothing on a chart changes until
// somebody picks a heavier one, and the heaviest is two pixels heavier than it.
// The two between split that evenly, a third of the way and two thirds: with
// only one between, the step from it to either end was a whole pixel, which
// on a busy chart is the difference between a line you look past and one you
// look at. A band drawn at 0.6 and a moving average drawn at 1.5 keep that
// difference at every weight.
export const WEIGHTS = [
  { name: 'Thin', add: 0 },
  { name: 'Medium', add: 2 / 3 },
  { name: 'Bold', add: 4 / 3 },
  { name: 'Thick', add: 2 },
]

// The one weight under a line's default, offered where the default is already
// a line you look at rather than past: a drawing's 1.5 pixels, which on a chart
// full of them was the thinnest there was. Half the default, so a fib's levels
// at one pixel go to half of one.
export const FINE = { name: 'Hairline', scale: 0.5 }

/**
 * The thickness each weight stands for, on a line whose default is `base`.
 * Rounded to a hundredth, so a width saved and read back matches its weight
 * rather than missing it by a float's last digit. `fine` puts a hairline
 * under the default, see FINE.
 */
export const weights = (base, fine = false) => {
  const out = WEIGHTS.map((w) => ({
    ...w, width: Math.round((base + w.add) * 100) / 100,
  }))
  if (fine) out.unshift({ name: FINE.name, add: 0, width: Math.round(base * FINE.scale * 100) / 100 })
  return out
}

/**
 * The weight in use, laid out the way a colour row is: a chip on the left with a
 * sample line in it, the name beside it, and which weight it is where a colour
 * row has its hex. The whole row opens it, as a colour row's does, into a chip
 * per weight, the one in use ringed the way the colour grid rings its colour,
 * and picking one folds it back.
 *
 * The chips float out to the left of the row, in a column from thinnest at the
 * top to thickest at the bottom, rather than opening underneath it: underneath,
 * they pushed every row below them down and the panel grew by a row while they
 * were open. Fixed and placed from the row, as the
 * colour grid is, so the panel's own scrolling cannot clip them; to the right
 * instead when the left has no room.
 *
 * A width saved before there were weights, between two of them, shows as itself
 * and is called Custom, until one is picked.
 */
export default function Thickness({ label = 'Thickness', value, base, fine = false, onChange, tipFor }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const popRef = useRef(null)
  const [at, setAt] = useState(null)
  useClickOutside(ref, () => setOpen(false), open)
  const all = weights(base, fine)
  const current = all.find((w) => Math.abs(value - w.width) < 0.01)

  useLayoutEffect(() => {
    if (!open || !ref.current || !popRef.current) { setAt(null); return }
    const r = ref.current.getBoundingClientRect()
    const box = popRef.current.getBoundingClientRect()
    // To the row's left where there is room. The column starts level with the
    // row and runs down, the way a list opened from a row does, kept inside
    // the window at the bottom.
    setAt({
      left: besideBox(r.left, r.right, box.width, window.innerWidth, 8, 8, 'left'),
      top: fit(r.top, box.height, window.innerHeight),
    })
  }, [open])

  return (
    <div className={`cp-row lw-row ${open ? 'on' : ''}`} ref={ref}>
      <button
        className="cp-line"
        onClick={() => setOpen((o) => !o)}
        aria-label={`${label}: ${current?.name || 'Custom'}`}
        aria-expanded={open}
        {...(tipFor?.('How thick the line is drawn') || {})}
      >
        <span className="cp-chip lw-sample"><i style={{ height: `${value}px` }} /></span>
        <span className="cp-name">{label}</span>
        <code className="cp-hex">{current?.name || 'Custom'}</code>
      </button>

      {open && (
        <div
          className="lw-chips pop-surface pop-raised"
          role="group"
          aria-label={label}
          ref={popRef}
          // Hidden for the one frame before it has been measured, rather than
          // drawn at the wrong place and moved.
          style={at ? { left: `${at.left}px`, top: `${at.top}px` } : { visibility: 'hidden' }}
        >
          {all.map((w) => {
            const on = w === current
            return (
              <button
                key={w.name}
                className={`lw-chip ${on ? 'on' : ''}`}
                onClick={() => { onChange(w.width); setOpen(false) }}
                aria-label={w.name}
                aria-pressed={on}
                {...(tipFor?.(w.name) || {})}
              >
                <i style={{ height: `${w.width}px` }} />
                <span>{w.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

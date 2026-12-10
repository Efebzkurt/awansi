import { useCallback, useRef, useState } from 'react'
import { Icon } from '../../shared/ui/Icons.jsx'
import { useEscape, useClickOutside } from '../../shared/lib/dismiss.js'

// The layouts on offer, drawn as the thing they produce.
//
// Named by their arrangement rather than by a count, because "three charts" does
// not say whether they are a row or a big one with two beside it, and the
// arrangement is the part you are choosing.
export const LAYOUTS = [
  { id: 'single', panes: 1, label: 'Single', cells: [[0, 0, 2, 2]] },
  { id: 'split-v', panes: 2, label: 'Two Across', cells: [[0, 0, 1, 2], [1, 0, 1, 2]] },
  { id: 'split-h', panes: 2, label: 'Two Down', cells: [[0, 0, 2, 1], [0, 1, 2, 1]] },
  {
    id: 'one-two', panes: 3, label: 'One and Two',
    cells: [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1]],
  },
  {
    id: 'quad', panes: 4, label: 'Four',
    cells: [[0, 0, 1, 1], [1, 0, 1, 1], [0, 1, 1, 1], [1, 1, 1, 1]],
  },
]

export function layoutById(id) {
  return LAYOUTS.find((l) => l.id === id) || LAYOUTS[0]
}

/**
 * `btnClass` is the button this picker wears: it sits on the chart widget's
 * tab and looks like the tab's other buttons. The menu drops under it, hung
 * from its right edge.
 */
export default function LayoutPicker({ value, onChange, btnClass = 'icon-btn', tipFor }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  // Close on an outside click or Escape. Listeners live on the document
  // because the click that should dismiss the menu is by definition one the
  // menu never sees.
  const close = useCallback(() => setOpen(false), [])
  useClickOutside(ref, close, open)
  useEscape(close, open)

  const current = layoutById(value)

  return (
    <div className="layout-picker" ref={ref}>
      <button
        className={`${btnClass} ${open ? 'on' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label="Choose layout"
        {...(tipFor?.(`Layout: ${current.label}`) || {})}
      >
        {/* One pane draws as a single filled square, which reads as a blank
            button rather than as the layout you are holding. The pack's layout
            mark says "this is the control for arrangements" instead; the
            arrangements that have something to show draw themselves, in
            outline like the tab's other icons, so the row reads as one set. */}
        {current.id === 'single'
          ? <Icon id="layout" size={14} />
          : <Glyph layout={current} size={14} outline />}
      </button>

      {open && (
        <div className="layout-menu pop-surface">
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              className={`menu-opt ${l.id === value ? 'on' : ''}`}
              onClick={() => { onChange(l.id); setOpen(false) }}
            >
              <Glyph layout={l} size={22} />
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// The glyph is generated from the same cell list the grid uses, so the icon
// cannot end up describing a layout the app does not render.
//
// `outline` draws it on the icon pack's own 24 grid in strokes, for a button
// among the pack's icons: filled blocks beside line icons read as heavier and
// as a different set. `filled` fills the outlined cells it names, by index,
// which is how the theme panel shows which chart it is setting.
export function Glyph({ layout, size, outline = false, filled = null }) {
  if (outline) {
    const pad = 3
    const gap = 2
    const unit = (24 - pad * 2 - gap) / 2
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
        fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round">
        {layout.cells.map(([x, y, w, h], i) => (
          <rect
            key={i}
            x={pad + x * (unit + gap)}
            y={pad + y * (unit + gap)}
            width={w * unit + (w - 1) * gap}
            height={h * unit + (h - 1) * gap}
            rx={1.5}
            fill={filled?.includes(i) ? 'currentColor' : 'none'}
          />
        ))}
      </svg>
    )
  }
  const gap = size > 16 ? 1.5 : 1
  const unit = (size - gap) / 2
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {layout.cells.map(([x, y, w, h], i) => (
        <rect
          key={i}
          x={x * (unit + gap)}
          y={y * (unit + gap)}
          width={w * unit + (w - 1) * gap}
          height={h * unit + (h - 1) * gap}
          rx={1}
          fill="currentColor"
        />
      ))}
    </svg>
  )
}

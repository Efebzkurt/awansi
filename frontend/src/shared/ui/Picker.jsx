import { useCallback, useRef, useState } from 'react'
import { useClickOutside } from '../lib/dismiss.js'
import SelectButton from './SelectButton.jsx'

// A choice out of a short list, drawn by this terminal rather than by the
// browser.
//
// A native <select> is the one control on the page that is not ours. Its list
// is drawn by the operating system, so it arrives in the OS accent colour at
// the OS font size with the OS highlight behind the current row, sitting over a
// panel built out of --panel, --line and 10px type. On Windows it is a white
// sheet with blue selection; the terminal around it is neither. Nothing in the
// stylesheet can reach it: the popup is not in the document.
//
// So the list is a div, and the parts that came free with <select> are written
// out here, Escape and the outside click that dismiss it, the arrow keys that
// walk it, the listbox roles a screen reader needs to call it a list of
// options. That is the whole cost, and it buys a control that looks like the
// rest of the terminal.
//
// Deliberately not a general menu. Every list this opens is four items of one
// line each, which is why there is no search, no scrolling and no flip-up when
// the window is short: the menu is shorter than the panel it opens over.
export default function Picker({
  options,
  value,
  onChange,
  label,
  className = '',
  // How the values are set in their column, on the button and in the list
  // together: `nums` right-aligns them, `mid` centres them. One flag for both
  // because they are the same column, the menu is the button opened up, and a
  // list that aligns differently from the value above it reads as a second
  // control.
  variant = '',
  // Which edge the menu hangs from. The grouping picker sits at the right end
  // of its row with the panel edge a few pixels away, and a left-hung menu
  // opens off the side of it.
  align = 'left',
  // What the button says when the value is none of the options: the list's
  // own name, drawn quieter. Without one the first option stands in, which is
  // right for a list that always has a choice and wrong for one that can be
  // set aside, a timeframe on a chart drawing range bars.
  placeholder = null,
  // A heading for each `group` the options carry, by group: { time: 'Time' }.
  // A group with no heading is still ruled off from the one before it.
  groupLabels = null,
  // An option may say more on the button than in the list, through its own
  // `button`: "Time - 5m" above a list that reads 5m, 15m, 1h. And a `tip`,
  // shown while the pointer is on its row: "1 minute" for 1m.
  tipFor,
  // For a list that holds more than one choice at once, one per group: the
  // trades' smallest and largest size. `chosen` says which rows are lit, in
  // place of the one equal to `value`, and `shows` is what the button says,
  // in place of that row's label. Both left out, the list is one choice.
  chosen = null,
  shows = null,
}) {
  const [open, setOpen] = useState(false)
  // Which row the keyboard is on, which is not which row is chosen: arrowing
  // through a list without committing to anything is the point of it.
  const [active, setActive] = useState(0)
  const ref = useRef(null)
  const btnRef = useRef(null)

  const isOn = (o) => (chosen ? chosen(o.value) : o.value === value)
  const found = options.findIndex(isOn)
  const idx = Math.max(0, found)
  const current = found < 0 && placeholder != null ? null : options[idx]
  const said = shows ?? (current ? (current.button ?? current.label) : placeholder)

  // Close on an outside click or Escape, the same way every other menu in here
  // does. The listeners live on the document because the click that should
  // dismiss a menu is by definition one the menu never sees.
  const close = useCallback(() => setOpen(false), [])
  useClickOutside(ref, close, open)

  const openAt = () => {
    setActive(idx)
    setOpen(true)
  }

  const choose = (v) => {
    onChange(v)
    setOpen(false)
    // Back to the button. A menu that closes leaving focus on nothing drops the
    // keyboard back to the top of the document, which on this page is a long
    // way from where the user was.
    btnRef.current?.focus()
  }

  // One handler on the wrapper rather than one per row: the keys that matter
  // are the same whether the button or the list has focus, and the list rows
  // are never focused individually, `aria-activedescendant` says which one is
  // current while focus stays on the button, which is what stops the screen
  // reader announcing a new element on every arrow press.
  const onKey = (e) => {
    if (e.key === 'Escape') {
      if (!open) return
      setOpen(false)
      btnRef.current?.focus()
      return
    }
    if (e.key === 'Tab') {
      setOpen(false)
      return
    }

    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) {
      e.preventDefault()
      if (!open) { openAt(); return }
      setActive((i) => (i + step + options.length) % options.length)
      return
    }
    if (e.key === 'Home' || e.key === 'End') {
      if (!open) return
      e.preventDefault()
      setActive(e.key === 'Home' ? 0 : options.length - 1)
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (open) choose(options[active].value)
      else openAt()
    }
  }

  const id = label ? `pick-${label.replace(/\W+/g, '-')}` : undefined

  // A row's own tip, where its option carries one: what a short label stands
  // for, "1 minute" beside 1m. Beside the row rather than under it, where it
  // would cover the next one.
  const rowTip = (o) => (o.tip && tipFor ? tipFor(o.tip, null, 'side') : null)

  return (
    <div
      className={`pick ${variant ? `pick-${variant}` : ''} ${open ? 'on' : ''}`}
      ref={ref}
      onKeyDown={onKey}
    >
      <SelectButton
        ref={btnRef}
        className={`pick-btn ${className}`}
        open={open}
        onClick={() => (open ? setOpen(false) : openAt())}
        aria-label={label}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        {...(tipFor?.(label) || {})}
      >
        {/* The button is as wide as the widest thing it can ever say, not as
            wide as what it says now. Grouping steps are 0.1, 1, 10 and 100 on
            BTCUSDT, and a button that fits itself to the value walks two
            characters wider as you step through them, taking the tabs beside
            it along with it, so choosing a grouping nudges the row it lives in.

            Every option is stacked in the same grid cell and all but one is
            hidden, which sizes the box to the longest of them in whatever font
            it actually renders in. Measured rather than estimated: `10` and
            `0.1` are the same two digits and a full stop, and no count of `ch`
            gets that right in a proportional face. */}
        <span className="pick-val">
          <span className={`pick-now${current || shows != null ? '' : ' sel-empty'}`}>{said}</span>
          {options.map((o) => (
            <span className="pick-ghost" key={o.value} aria-hidden="true">{o.button ?? o.label}</span>
          ))}
          {placeholder != null && (
            <span className="pick-ghost" aria-hidden="true">{placeholder}</span>
          )}
          {shows != null && (
            <span className="pick-ghost" aria-hidden="true">{shows}</span>
          )}
        </span>
      </SelectButton>

      {open && (
        <div className={`pick-menu pop-surface pick-${align}`} role="listbox" aria-label={label}>
          {options.map((o, i) => [
            // Where the options change kind: an option may carry a `group`,
            // and the list is headed or ruled wherever it starts. The keys
            // still walk every row, these are only for the eye.
            (i === 0 || o.group !== options[i - 1].group) && (
              groupLabels?.[o.group]
                ? (
                  <div className={`pick-head${i > 0 ? ' pick-head-rule' : ''}`} key={`head-${o.value}`} role="presentation">
                    {groupLabels[o.group]}
                  </div>
                )
                : i > 0 && <div className="pick-sep" key={`sep-${o.value}`} role="separator" />
            ),
            <div
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={isOn(o)}
              className={`pick-row ${i === active ? 'at' : ''} ${isOn(o) ? 'on' : ''}`}
              // mousedown rather than click: the document listener that closes
              // this menu also fires on mousedown, and on the same event the
              // row would be gone before the click landed on it.
              onMouseDown={(e) => { e.preventDefault(); rowTip(o)?.onMouseDown?.(e); choose(o.value) }}
              onMouseEnter={(e) => { setActive(i); rowTip(o)?.onMouseEnter?.(e) }}
              onMouseLeave={(e) => rowTip(o)?.onMouseLeave?.(e)}
            >
              {o.label}
            </div>,
          ])}
        </div>
      )}
    </div>
  )
}

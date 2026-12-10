import { forwardRef } from 'react'

/**
 * The button of a select: what is chosen, and a caret saying it opens a list.
 *
 * Written once for every list that opens from a value. Picker draws its button
 * with it, and so does anything whose list is not a Picker's, a widget's pair
 * (PairSelect), whose list is the symbol search. The look comes from the
 * caller's class: `.sel-btn` is the boxed select (widgets/select.css), and
 * `.sel-btn.sel-sm` its small size, the book's band width and the trades'
 * size line.
 *
 * Forwards its ref, because the list it opens hands focus back to it.
 */
const SelectButton = forwardRef(function SelectButton(
  { className = '', open = false, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={className}
      aria-haspopup="listbox"
      aria-expanded={open}
      {...rest}
    >
      {children}
      {/* Five pixels of chevron, drawn here rather than added to the icon
          pack: that pack is a set of line marks at 18px and this is a piece
          of the control's own furniture, at a size where a stroked glyph
          would be a smudge. */}
      <svg className="pick-caret" width="7" height="4" viewBox="0 0 7 4" aria-hidden="true">
        <path d="M0 0h7L3.5 4z" fill="currentColor" />
      </svg>
    </button>
  )
})

export default SelectButton

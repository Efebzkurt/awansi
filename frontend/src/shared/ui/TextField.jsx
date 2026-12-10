import { forwardRef } from 'react'

/**
 * The terminal's text field: every box a figure or a word is typed into, the
 * ticket's size, the TP and SL prices, the margin to move, the withdrawal, the
 * share of a position to close, the indicator search and settings, the symbol
 * search and a colour's hex.
 *
 * Nine of these were written by hand with nine sets of colours, three corner
 * radii and three focus colours, and the withdrawal's came out darker than the
 * rest. The look is the widget's, see styles/widgets/field.css; the size is the
 * caller's, through `className`, so each box keeps the width and the type it
 * was drawn at.
 *
 * Everything else is an input's own: a ref, inputMode, aria-invalid for a
 * value the field cannot take.
 */
const TextField = forwardRef(function TextField({ className = '', type = 'text', ...rest }, ref) {
  return <input ref={ref} type={type} className={['field', className].filter(Boolean).join(' ')} {...rest} />
})

export default TextField

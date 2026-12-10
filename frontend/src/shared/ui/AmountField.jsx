import { forwardRef } from 'react'
import TextField from './TextField.jsx'

/**
 * A figure typed in a currency: the TextField, with the unit it is in written
 * after it.
 *
 * The ticket's size and limit price, the target and stop, and the margin to
 * move on a position. Each was a row, the field and a span for the unit,
 * written out by hand, and the ticket's price was drawn without the unit and
 * at a different size from the size box under it.
 *
 * `unit` is the word after the box, left off where there is none. `className`
 * sizes the row, `inputClassName` the box (the dialogs draw theirs larger).
 * `children` go after the unit, for a control that fills the box: the
 * Transfer dialog's Max. `boxed` draws the unit and those inside the box, at
 * its right end, as Binance draws its Amount. Everything else is the input's
 * own: a ref, an id, inputMode, aria-invalid.
 */
const AmountField = forwardRef(function AmountField(
  { unit, boxed = false, className = '', inputClassName = '', inputMode = 'decimal', children, ...rest }, ref,
) {
  return (
    <div
      className={['amount-field', boxed ? 'amount-boxed' : '', className].filter(Boolean).join(' ')}
      aria-invalid={boxed ? rest['aria-invalid'] : undefined}
    >
      <TextField
        ref={ref}
        className={['amount-input', inputClassName].filter(Boolean).join(' ')}
        inputMode={inputMode}
        {...rest}
      />
      {unit && <span className="amount-unit">{unit}</span>}
      {children}
    </div>
  )
})

export default AmountField

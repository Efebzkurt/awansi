/**
 * A tick box: an outlined square when off, filled with a tick when on.
 *
 * `CheckMark` is the box alone, for a row that is already a button of its own
 * (the indicator list's rows, which carry a name and a sentence beside it).
 * `Checkbox` is the box with its words, pressed as one: the ticket's TP/SL.
 *
 * The indicator list drew the box first, under a class named after it; the
 * ticket wanted the same mark, so it is one widget now. See
 * styles/widgets/check.css.
 */
export function CheckMark({ on = false, className = '' }) {
  return <span className={['check-box', className].filter(Boolean).join(' ')}>{on && <i />}</span>
}

export default function Checkbox({ checked = false, onChange, disabled = false, className = '', children }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      className={['check', className].filter(Boolean).join(' ')}
      onClick={() => onChange?.(!checked)}
    >
      <CheckMark on={checked} />
      <span className="check-label">{children}</span>
    </button>
  )
}

/**
 * The wash behind a dialog, and the click that dismisses it.
 *
 * Seven components rendered one of these, and every one of them wrote the same
 * line to do it:
 *
 *   onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
 *
 * That test is not obvious and it is easy to get subtly wrong. `onClick` here
 * dismisses on a drag that started inside the dialog and ended outside it,
 * which is what happens every time somebody selects text in a field and
 * releases past the edge; `currentTarget` is what keeps a click on the dialog
 * itself from counting. Seven copies of a thing like that is seven chances for
 * one of them to be written with onClick.
 *
 * `align` is the one real difference between them and it is a deliberate one.
 * A dialog of a fixed size wants to be centred. One that changes height as you
 * type does not: centred, every keystroke that narrows a list slides the search
 * box further down the screen, so those hang from the top instead.
 *
 * `tone` is the other. The terminal's own dialogs dim the chart just enough to
 * say it is waiting, because that chart is what the numbers in the dialog are
 * about and it has to stay readable. The ones drawn in the landing page's
 * materials are the product talking rather than the instrument, and they take
 * the room down further.
 */
export default function Scrim({
  onClose,
  align = 'top',
  tone = 'light',
  className = '',
  children,
  ...rest
}) {
  const classes = [
    'scrim',
    align === 'center' ? 'scrim-center' : '',
    tone === 'deep' ? 'scrim-deep' : '',
    className,
  ].filter(Boolean).join(' ')
  return (
    <div
      className={classes}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}
      {...rest}
    >
      {children}
    </div>
  )
}

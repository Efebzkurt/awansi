import { forwardRef } from 'react'
import Scrim from './Scrim.jsx'

/**
 * The terminal's dialog: the wash, the panel, and a head with the title on the
 * left and the close cross on the right.
 *
 * Eight dialogs wrote this out by hand, leverage, TP and SL, position margin,
 * the margin and position mode pickers, the yes or no before an order, chart
 * colours, exchanges and the wallet's history, and each copy carried the class
 * names of whichever dialog it had been copied from: an indicator's close
 * button on the margin dialog, the leverage dialog's head on the wallet's
 * history. Now there is one, and the names say what the part is.
 *
 * `skin="ticket"` is the order ticket's surface, lighter and rounder, for the
 * dialogs opened from the ticket and the blotter. Without it a dialog is on the
 * application's own panel, which is right for the chart's and the account's.
 *
 * `scope` is the market or venue the dialog is about, drawn as a tag beside the
 * title. `head` replaces the title when the head holds something else, the
 * indicator search; the close cross stays where it always is.
 *
 * `label` names the dialog for a screen reader when the title alone would not,
 * and defaults to the title and scope together.
 *
 * `actions` are drawn in the head left of the close cross: the reset icon on
 * Lines & Tags, see ResetButton.
 *
 * `align` defaults to centred on the ticket's skin: those are small dialogs of
 * a fixed size, and every one of them asked to be centred but Transfer, which
 * hung from the top of the window. The plain skin hangs from the top, for the
 * dialogs whose height changes as a list is filtered.
 */
const Dialog = forwardRef(function Dialog({
  title,
  scope,
  head,
  headClassName = '',
  label,
  onClose,
  skin = 'plain',
  as: As = 'div',
  align,
  tone,
  actions,
  className = '',
  children,
  ...rest
}, ref) {
  const classes = ['dlg', skin === 'ticket' ? 'dlg-ticket' : '', className].filter(Boolean).join(' ')
  const name = label ?? (scope ? `${title}, ${scope}` : title)
  return (
    <Scrim onClose={onClose} align={align ?? (skin === 'ticket' ? 'center' : undefined)} tone={tone}>
      <As ref={ref} className={classes} role="dialog" aria-label={name} {...rest}>
        <div className={['dlg-head', headClassName].filter(Boolean).join(' ')}>
          {head ?? (
            <span className="micro">
              {title}
              {scope && <span className="dlg-scope">{scope}</span>}
            </span>
          )}
          {actions ? (
            <div className="dlg-end">
              {actions}
              <button type="button" className="dlg-x" onClick={onClose} aria-label="close">&times;</button>
            </div>
          ) : (
            <button type="button" className="dlg-x" onClick={onClose} aria-label="close">&times;</button>
          )}
        </div>
        {children}
      </As>
    </Scrim>
  )
})

export default Dialog

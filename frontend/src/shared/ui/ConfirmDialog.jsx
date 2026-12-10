import Dialog from './Dialog.jsx'
import { useEscape } from '../lib/dismiss.js'

/**
 * A yes or no before something goes to the exchange, in the terminal's own
 * dialog.
 *
 * window.confirm did this, and it is the browser's box: the operating system's
 * font and buttons drawn over a panel built out of this terminal's tokens, and a
 * modal that stops the page, the chart's feed included, until it is answered.
 * This is the leverage dialog's shell, the one the mode pickers open in, with
 * the question as its title, what happens as the note, and Cancel beside the
 * action.
 *
 * The action takes focus, so Enter answers yes the way it did in the browser's
 * box. Escape and a press on the wash are Cancel. `scope` is the market the
 * question is about, drawn as a tag beside the title the way the pickers draw it.
 */
export default function ConfirmDialog({ title, scope, detail, action, onConfirm, onClose }) {
  useEscape(onClose)

  return (
    <Dialog
      title={title}
      scope={scope}
      onClose={onClose}
      align="center"
      skin="ticket"
      className="dlg-confirm"
      role="alertdialog"
    >
      <p className="hint dim">{detail}</p>

      <div className="dlg-actions">
        <button className="dlg-btn" onClick={onClose}>Cancel</button>
        <button className="dlg-btn dlg-primary" autoFocus onClick={onConfirm}>{action}</button>
      </div>
    </Dialog>
  )
}

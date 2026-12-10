import ConfirmDialog from '../../shared/ui/ConfirmDialog.jsx'
import { fmt } from '../../shared/lib/format.js'
import { resizeSaid } from './levels.js'

/**
 * What a retyped level would do to the order under it, before it does it.
 *
 * Retyping a stop's worth resizes the position, which is the part of the gesture
 * nobody expects: the number typed is an outcome and the number changed is the
 * order. So the change is stated and pressed for. What it says is resizeSaid's;
 * all this does is lay the three parts out, the sentence, the figures, and what
 * leaves the browser.
 *
 * This is the terminal's dialog, the one the margin mode and leverage pickers
 * open in. It used to be a panel of its own drawn on --panel, and --panel inside
 * a pane is the chart's panel: a chart set to a black ground painted this box
 * black, while every other dialog in the terminal kept the application's shades.
 * ConfirmDialog is on .dlg, which takes those shades back.
 */
export default function ResizeAsk({
  zone, money, level, fromQty, toQty, entry, dp, quoteAsset, staged, onConfirm, onClose,
}) {
  const said = resizeSaid(
    { zone, money, level, entry, fromQty, toQty, quoteAsset, staged }, dp,
  )
  return (
    <ConfirmDialog
      title="Resize the Order"
      detail={(
        <>
          <span className="resize-what">{said.happens}</span>
          <span className="resize-size">
            Size {fmt(fromQty, 6)} <em>&rarr;</em> <b>{fmt(toQty, 6)}</b>
          </span>
          <span className="resize-size">
            Order {fmt(fromQty * entry, 2)} <em>&rarr;</em>{' '}
            <b>{fmt(toQty * entry, 2)} {quoteAsset}</b>
          </span>
          <span className="resize-sends">{said.sends}</span>
        </>
      )}
      action={said.action}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}

/**
 * What the exchange just said.
 *
 * Every toast here is triggered by a frame the venue sent, an acknowledgement,
 * a fill, a rejection with the venue's own reason. None of them fire because
 * the chart crossed a line. That distinction is the whole point of the private
 * stream, and it is why "order accepted" here means the exchange accepted it,
 * not that we managed to send it.
 *
 * Every one of them clears itself after six seconds, and a click clears it
 * sooner. None of them is the only record of what it says, the order panel
 * and the position readout are still there afterwards, so nothing here is
 * worth making somebody dismiss by hand.
 *
 * Some carry a button. Those are the ones where the terminal knows what would
 * fix it, connecting an exchange, and they are drawn in the
 * ordinary colours rather than the alarm ones: an errand is not an error, and
 * the reader should be reaching for the button rather than reading a red
 * sentence about what they are not allowed to do.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import { useOverlayRoot } from '../../shared/lib/overlay.js'
import Button from '../../shared/ui/Button.jsx'
import { TOAST_MS } from './useToasts.js'

/**
 * How long a toast has left, as a line along its foot that runs out when it
 * goes. Started from when the toast was put up, `at`, rather than from when
 * this was drawn: moved into a full screen widget, it is a new line, and
 * carries on from where the old one was instead of starting over. A toast
 * replaced in place has a new `at`, and the caller keys this by it, so its
 * line starts again with its time.
 *
 * The head start is worked out once, as the line appears, and never again.
 * Worked out on every render it moved a running animation's delay, which
 * moves the animation: each render jumped the line on by the time already
 * gone, and it ran out seconds before the toast did.
 */
function Life({ at }) {
  const [gone] = useState(() => (at ? Math.min(TOAST_MS, Math.max(0, Date.now() - at)) : 0))
  return (
    <span
      className="toast-life"
      aria-hidden="true"
      style={{ animationDuration: `${TOAST_MS}ms`, animationDelay: `${-gone}ms` }}
    />
  )
}

export default function Toasts({ toasts, onDismiss }) {
  const [tip, tipFor] = useTips()
  // Inside the full screen widget while there is one, where the browser draws
  // nothing else. See useOverlayRoot.
  const root = useOverlayRoot()
  if (!toasts.length || !root) return null

  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (t.action ? (
        // A div, not a button: the action is a button and one cannot nest
        // inside another. Dismissal moves to its own control, which is also
        // what stops a hand aiming for "Connect" from clearing the toast by
        // missing it.
        <div key={t.id} className={`toast toast-${t.kind} toast-doing`}>
          <span className="toast-dot" />
          <span className="toast-body">
            <strong>{t.title}</strong>
            {t.detail && <span className="toast-detail">{t.detail}</span>}
            <Button
              className="toast-act"
              onClick={() => { onDismiss(t.id); t.action.onClick() }}
            >
              {t.action.label}
            </Button>
          </span>
          <button
            className="toast-x"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss"
            {...tipFor('Dismiss')}
          >
            {'\u00d7'}
          </button>
          <Life key={t.at} at={t.at} />
        </div>
      ) : (
        <button
          key={t.id}
          className={`toast toast-${t.kind}`}
          onClick={() => onDismiss(t.id)}
          {...tipFor('Click to dismiss')}
        >
          <span className="toast-dot" />
          <span className="toast-body">
            <strong>{t.title}</strong>
            {t.detail && <span className="toast-detail">{t.detail}</span>}
          </span>
          <Life key={t.at} at={t.at} />
        </button>
      )))}

      <Tip tip={tip} />
    </div>,
    root,
  )
}


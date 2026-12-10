/**
 * The glass material, as components.
 *
 * What this folder is for. The material had been written out five times across
 * three stylesheets and reached for by class name in every component that
 * wanted it, which is two kinds of duplication: the values, and the knowledge
 * of which class names add up to a button. Tokens fixed the first. These fix
 * the second.
 *
 * The rule for what belongs here: a second screen would want it. The glass a
 * button is made of, yes. The width of the exchanges dialog, no, that stays
 * with the dialog.
 *
 * Nothing outside design/ should be spelling these class names by hand. If a
 * component needs a glass button it imports GlassButton; if the button then
 * needs to change, it changes once, here, and every screen moves with it.
 */

/**
 * A control made of it.
 *
 * One material for every button on a glass panel, which is the correction this
 * replaced. There was a quieter variant for a while, a four percent fill on the
 * buttons that were not the point of the dialog, and it had one consequence
 * that made it wrong: on a dialog whose key is already connected, and on the
 * account menu, every single button was the quiet one. So the whole exercise
 * reached none of the buttons anybody could actually see. Where something needs
 * to be quieter now it is said with size or position.
 *
 * `size="sm"` is for the ones that sit inline in a row of facts. Connect and
 * Subscribe live beside a label in a 236px menu, and the full button would
 * break the row open. Same glass, smaller box.
 *
 * `tone="danger"` reddens on hover only. The ask red is the one colour in here
 * that already means something, and a disconnect that looks like every other
 * button is a disconnect somebody presses by accident.
 *
 * `busy` is the same state Button carries, and for the same reason: the ring,
 * the label and the disable are one thing, and the sites that wrote them by
 * hand did not all remember the disable. A button that reads "Switching" and
 * still takes a second click sends the thing twice.
 *
 * `aria-busy` rides along so the stylesheet can tell the two disables apart. A
 * button with nothing to do dims; a button that is doing its thing does not,
 * because its spinner and its label are the most important thing on screen.
 */
export function GlassButton({
  size = 'md',
  tone = 'default',
  busy = false,
  busyLabel = '',
  disabled = false,
  className = '',
  type = 'button',
  children,
  ...rest
}) {
  const classes = [
    'glass-btn',
    size === 'sm' ? 'glass-btn-sm' : '',
    tone === 'danger' ? 'glass-btn-danger' : '',
    className,
  ].filter(Boolean).join(' ')
  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && busyLabel
        ? <><span className="spin" />{busyLabel}</>
        : children}
    </button>
  )
}

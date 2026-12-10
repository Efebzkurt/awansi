/**
 * The terminal's own button: flat, hairline-edged, the language of the desk.
 *
 * Kept apart from GlassButton on purpose, and the reason is in styles.css: the
 * instrument is flat panels and hairlines, which is right for a tool and wrong
 * for the product talking. A dialog drawn in the landing page's materials takes
 * the glass one; a control sitting in a row of other controls takes this.
 *
 * Two things it folds in, both of which were being written by hand.
 *
 * `block` is the full-width form of it, which was `cta cta-block` at every call
 * site that wanted it.
 *
 * `busy` is the one worth having. Seven buttons across four files spelled out
 * the same ternary:
 *
 *   {busy ? <><span className="spin" />One Moment</> : 'Pay'}
 *
 * and not all of them remembered to disable the button while it said so, which
 * is the bug that ternary exists to prevent: a button that reads "One Moment"
 * and still takes a second click sends the thing twice. Passing `busy` gets the
 * ring, the label and the disable together, because they are one state and
 * should not be three separate things to remember.
 */
export default function Button({
  block = false,
  busy = false,
  busyLabel = '',
  disabled = false,
  className = '',
  type = 'button',
  children,
  ...rest
}) {
  const classes = ['cta', block ? 'cta-block' : '', className].filter(Boolean).join(' ')
  return (
    <button type={type} className={classes} disabled={disabled || busy} {...rest}>
      {busy && busyLabel
        ? <><span className="spin" />{busyLabel}</>
        : children}
    </button>
  )
}

/**
 * A button in a group where one of them is on.
 *
 * The `.tf` shape: timeframes, the indicator button, follow, fullscreen, the
 * percentage row on the size box, the venue row. Eight of them, and every one
 * was written the same way:
 *
 *   className={`tf ${cond ? 'on' : ''}`}
 *
 * Which is small enough to look harmless and is the reason the accent wash
 * ended up meaning two different things earlier in this same refactor. A state
 * spelled out by hand at every call site is a state that eventually gets
 * spelled differently at one of them.
 *
 * aria-pressed comes with it, which most of the copies were not bothering to
 * emit. `toggle={false}` is for the ones that wear this shape without being a
 * switch: the close cross on a pane is a .tf because it sits in that row and
 * has to match it, not because it turns anything on.
 */
export default function Toggle({
  on = false,
  toggle = true,
  label,
  tip,
  tipFor,
  className = '',
  type = 'button',
  children,
  ...rest
}) {
  const classes = ['tf', on ? 'on' : '', className].filter(Boolean).join(' ')
  return (
    <button
      type={type}
      className={classes}
      {...(toggle ? { 'aria-pressed': on } : {})}
      {...(label ? { 'aria-label': label } : {})}
      {...(tip && tipFor ? tipFor(tip) : {})}
      {...rest}
    >
      {children}
    </button>
  )
}

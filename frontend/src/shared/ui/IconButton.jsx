/**
 * A square button that holds an icon and nothing else.
 *
 * There were three of these and two stylesheets' worth of rules behind them:
 * the keyboard button at the top left, the exchange mark beside the balances,
 * and the watchlist toggle at the top right. Same element, same tip, same
 * pressed state, written out each time, and by the time anybody compared them
 * they had already drifted: 28 by 26 against 26 by 24, and two different
 * answers for what "on" looks like. That is what duplication costs here. It is
 * not the typing, it is that the copies stop matching and nobody notices.
 *
 * The icon comes from outside. This owns the box, the border, the hit area and
 * the states; what goes in it is the caller's business, whether that is an
 * <Icon>, an exchange's mark, or a character.
 *
 * `tip` is passed rather than spread by the caller because every one of these
 * had a tooltip and every one of them spread it by hand. tipFor comes from
 * useTips, which the header already holds.
 *
 * `toggle` is what separates the two kinds. The watchlist button is a switch
 * and says so with aria-pressed; the exchange mark opens a dialog and would be
 * claiming a state it does not have. Both look identical, which is exactly why
 * the distinction has to be a prop rather than left to whoever writes the next
 * one.
 */
export default function IconButton({
  icon,
  label,
  on = false,
  toggle = false,
  tip,
  tipFor,
  className = '',
  type = 'button',
  children,
  ...rest
}) {
  const classes = ['icon-btn', on ? 'on' : '', className].filter(Boolean).join(' ')
  return (
    <button
      type={type}
      className={classes}
      aria-label={label}
      {...(toggle ? { 'aria-pressed': on } : {})}
      {...(tip && tipFor ? tipFor(tip) : {})}
      {...rest}
    >
      {icon ?? children}
    </button>
  )
}

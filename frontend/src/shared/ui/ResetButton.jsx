import IconButton from './IconButton.jsx'
import { Icon } from './Icons.jsx'

/**
 * Back to the defaults, as an icon in a panel's head: left of the close cross
 * on a dialog (Lines & Tags), at the right end of a floating panel's
 * heading (Colours). It was a full-width button at the foot of each, the last
 * thing in the panel and the size of the thing the panel is for.
 *
 * `label` says what goes back, for a screen reader and as the tip.
 */
export default function ResetButton({ label, onClick, tipFor, className = '' }) {
  return (
    <IconButton
      className={['head-btn', className].filter(Boolean).join(' ')}
      label={label}
      tip={label}
      tipFor={tipFor}
      onClick={onClick}
    >
      <Icon id="reset" size={15} stroke={2} />
    </IconButton>
  )
}

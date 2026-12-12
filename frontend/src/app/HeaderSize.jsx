// The size line in the header, while the order ticket is hidden.
//
// Somebody who aims every order on the chart, a click to plan it and a right
// click to send it, touches nothing on the ticket but its size line, and the
// ticket's whole column is room the chart could have. So the ticket can be
// hidden by the eye on its tab, and this is what is left of it: the same line,
// the same stops, the size it sets, the leverage the line's far end is made
// of, and the eye that brings the ticket back. They are the ticket's own
// SizeLine and Leverage, so the two cannot size or save differently.

import IconButton from '../shared/ui/IconButton.jsx'
import { Icon } from '../shared/ui/Icons.jsx'
import { fmt } from '../shared/lib/format.js'
import SizeLine from '../features/ticket/SizeLine.jsx'
import Leverage from '../features/ticket/Leverage.jsx'

export default function HeaderSize({
  instrument, balance, leverage, onLeverage, onLeverageDone, qty, onQty, disabled, onShow, tipFor,
}) {
  const quote = instrument?.quote || 'USDC'
  const n = Number(qty) || 0
  return (
    <div className="hd-size">
      <IconButton
        onClick={onShow}
        label="show the order ticket"
        tip="Show ticket"
        tipFor={tipFor}
        icon={<Icon id="eyeOff" size={14} stroke={2} />}
      />
      <SizeLine
        className="hd-size-line"
        instrument={instrument}
        balance={balance}
        leverage={leverage}
        qty={qty}
        onQty={onQty}
        disabled={disabled}
      />
      {/* What the line is set to. */}
      <span className="hd-size-fig">{n > 0 ? `${fmt(n, 2)} ${quote}` : '-'}</span>
      {/* And the leverage its far end is made of: a press opens the
          ticket's own leverage dialog, and Save writes it to the exchange. */}
      <Leverage
        className="lev-x hd-lev"
        instrument={instrument}
        balance={balance}
        leverage={leverage}
        onLeverage={onLeverage}
        onLeverageDone={onLeverageDone}
        disabled={disabled}
        tipFor={tipFor}
      />
    </div>
  )
}

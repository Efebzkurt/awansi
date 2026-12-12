// The order ticket: the pair's margin mode and leverage, the size they imply,
// and the margin that size posts.
//
// It lived under the depth in one column, then on the chart's right edge. It
// is a widget of the desk now, see TicketWidget.jsx: every entry is aimed on
// the chart and sized here, so it cannot be closed (only hidden, by the eye on
// its tab, with the header drawing its size line meanwhile),
// but it can stand on either side of the chart.
//
// One form, an exchange's own: a limit or a market, a price, a size, and Buy
// or Sell, which sends. See ClassicForm. There was a second, Visual, which
// drew only the size and left the sending to the chart. It went: the chart's
// L and M and its order menu aim an order with this same size whichever form
// the ticket draws, so a mode for it chose nothing.
//
// Everything it draws is given to it. The ticket's own state is not here
// because the chart writes to it too: dragging a level sizes the order, so it
// lives in features/ticket/useTicket.js where both can reach it.

import { useState } from 'react'
import { MarginModeDialog } from './ModePicker.jsx'
import Size from './Size.jsx'
import ClassicForm from './ClassicForm.jsx'
import { nameOf } from '../../shared/lib/venues.js'
import Button from '../../shared/ui/Button.jsx'
import PairSelect from '../../shared/ui/PairSelect.jsx'

export default function Ticket({
  account, activeSymbol, activePrice, activeInstrument,
  leverage, setLeverage, saveLeverage, sizeUsd, setSizeUsd, sizingBalance, canTrade,
  // Where the ticket's size would be liquidated, long and short, at the live
  // price. See App's ticketLiq.
  ticketLiq,
  // How the charted market is margined, as the venue reports it. Per market,
  // which is why it sits beside the leverage rather than in the account dialog.
  marginMode,
  me, setConnectVenue, setShowExchanges, tipFor,
  // The form's send.
  fireNow,
  // What is drawn in place of the pair's name, the desk's pair select.
  pair = null,
}) {
  const [marginPicker, setMarginPicker] = useState(false)

  // The margin mode, the leverage and the size, inside the form, with the
  // form's price drawn between the settings and the size, and its TP/SL and
  // Buy and Sell under the size line.
  const size = (between, after) => (
    <Size
      between={between}
      after={after}
      instrument={activeInstrument}
      price={activePrice}
      balance={sizingBalance}
      leverage={leverage}
      onLeverage={setLeverage}
      onLeverageDone={saveLeverage}
      qty={sizeUsd}
      onQty={setSizeUsd}
      disabled={!canTrade}
      marginMode={marginMode}
      onMarginMode={() => setMarginPicker(true)}
      liq={ticketLiq}
      tipFor={tipFor}
    />
  )

  return (
    <>
      {/* Outside the card, so the ticket's gate and veil have no say over a
          dialog. */}
      {marginPicker && marginMode && (
        <MarginModeDialog
          account={account}
          venue={account.venue}
          symbol={activeSymbol}
          onlyIsolated={!!activeInstrument?.only_isolated}
          onClose={() => setMarginPicker(false)}
        />
      )}

      <div className="ticket">
        {/* Which market it trades: on the desk a select of the charts'
            pairs, see TicketWidget; on the phone, its one chart's, named. */}
        {pair || <PairSelect className="tk-pair" symbol={activeSymbol} locked />}

        {/* Everything an order needs, behind one gate. With nothing to trade
            with, the panel is out of focus, and the one button in front of it is the thing to do
            about that. */}
        <div className={`tk-gate${canTrade ? '' : ' locked'}`}>
          <div className="tk-gate-body">
            <ClassicForm
              symbol={activeSymbol}
              price={activePrice}
              priceDp={activeInstrument?.price_dp ?? 2}
              quote={activeInstrument?.quote || 'USDC'}
              disabled={!canTrade}
              onSend={fireNow}
            >
              {size}
            </ClassicForm>
          </div>

          {/* Why it will not fire, as the button that fixes it. */}
          {!canTrade && (
            <div className="tk-veil">
              {/* A daemon started with --auth=none has no account, and
                  nothing here can give it one. */}
              {!me.authed ? (
                <Button className="tk-veil-cta" disabled>Market data only</Button>
              ) : (
                <Button
                  className="tk-veil-cta"
                  onClick={() => { setConnectVenue(''); setShowExchanges(true) }}
                >
                  Connect an exchange
                </Button>
              )}
            </div>
          )}
        </div>

        {/* The connection this account's numbers come from. A position priced
            against a stream that stopped is the failure this line exists to
            make visible, and orders are held while it says so. */}
        {canTrade && account.stale && (
          <p className="hint tk-warn">
            The {nameOf(account.venue)} connection is interrupted, so balances and
            positions are the last known, and orders are held until it is back
          </p>
        )}
      </div>
    </>
  )
}

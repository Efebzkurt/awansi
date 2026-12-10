import { useState } from 'react'
import Dialog from '../../shared/ui/Dialog.jsx'
import Toggle from '../../shared/ui/Toggle.jsx'
import { fmt } from '../../shared/lib/format.js'
import { quoteOf } from '../../shared/lib/symbol.js'
import { liquidationWithMargin } from '../ticket/liquidation.js'
import { useEscape } from '../../shared/lib/dismiss.js'
import AmountField from '../../shared/ui/AmountField.jsx'

/**
 * The margin behind one isolated position: adding to it, and taking it off.
 *
 * The only control in this terminal that moves a liquidation price without
 * changing a position's size. Everything else that moves it is a trade: adding
 * to the position, closing part of it, changing the leverage the next order
 * goes on at. This moves money into the wall around one market and leaves the
 * trade alone.
 *
 * So the question it has to answer is not how many dollars are going across.
 * It is where the price ends up, and that is the figure under the box: worked
 * from the venue's own size, entry and wallet against the market's ladder, and
 * drawn only where the ladder is known. A dash is the honest answer for a
 * market this account has not been told the maintenance rates for.
 *
 * Cross has nothing to open this on. A cross position draws on the whole
 * account, there is no margin of its own to change, and the row does not offer
 * the control at all; the daemon refuses it again for the tab that was open
 * before somebody switched the market in Hyperliquid's own app.
 *
 * `free` is what the margin asset has available, undefined where no sheet has
 * been read. `tiers` is the market's leverage ladder, or null. `strict` is
 * a market whose margin can only be added to while the position is open, and
 * then Remove is not offered.
 */
export default function PositionMargin({ position, dp = 2, free, tiers, strict = false, onSend, onClose }) {
  // Add first, because it is the press that buys room, and because the other
  // one is refused far more often than it is accepted.
  const [way, setWay] = useState('add')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  useEscape(onClose)

  const quote = quoteOf(position.symbol)
  const long = position.side === 'buy'
  const wallet = position.iso_wallet || 0
  const adding = way === 'add'

  const want = Number(amount) || 0
  const delta = adding ? want : -want

  // What the position would be holding, and where the venue would take it.
  const after = wallet + delta
  const moved = want > 0 && after > 0
    ? liquidationWithMargin({
      side: long ? 'long' : 'short',
      qty: position.qty,
      entry: position.entry,
      wallet: after,
      tiers,
    })
    : 0

  // The two refusals worth making here rather than at the exchange, because
  // both are certain and both arrive from the venue as a refusal about a
  // balance.
  //
  // Everything else is the venue's to answer. What it will actually let off an
  // isolated position is less than the wallet, by a maintenance margin worked
  // at a mark that moves while this dialog is open, so a figure computed here
  // would be a second opinion offered with more confidence than it deserves.
  const beyondFree = adding && free != null && Number.isFinite(free) && want > free
  const beyondWallet = !adding && want >= wallet
  const nothingToSend = !(want > 0) || beyondFree || beyondWallet

  const send = async () => {
    if (nothingToSend) return
    setError('')
    setSending(true)
    try {
      await onSend(delta)
      onClose()
    } catch (e) {
      setError(String(e?.message || e))
      setSending(false)
    }
  }

  return (
    <Dialog
      as="form"
      title="Position Margin"
      scope={position.symbol}
      onClose={onClose}
      align="center"
      skin="ticket"
      onSubmit={(e) => { e.preventDefault(); send() }}
    >
        {/* What the change is being made against, in the venue's own figures.
            The margin is the isolated wallet rather than the row's margin
            column: that column is notional over leverage, and the wallet is
            what was posted plus anything added since, which is the number this
            dialog moves. */}
        <div className="fig-rows">
          <div className="fig-row">
            <span className="dim">Market</span>
            <span className={long ? 'tpsl-long' : 'tpsl-short'}>
              {position.symbol} {long ? 'Long' : 'Short'}
              {position.leverage > 0 ? ` ${position.leverage}x` : ''}
            </span>
          </div>
          <div className="fig-row">
            <span className="dim">Margin Now</span>
            <span>{fmt(wallet, 2)} {quote}</span>
          </div>
          <div className="fig-row">
            <span className="dim">Liquidation</span>
            <span>{position.liq > 0 ? `${fmt(position.liq, dp)} ${quote}` : '-'}</span>
          </div>
        </div>

        {/* Which way the money goes. Two words rather than a signed box: a
            minus typed into a field is a minus that can be missed, and this is
            the one press on the panel that moves a liquidation nearer. */}
        <div className="pm-ways">
          <Toggle on={adding} onClick={() => { setWay('add'); setError('') }}>Add</Toggle>
          {!strict && (
            <Toggle on={!adding} onClick={() => { setWay('off'); setError('') }}>Remove</Toggle>
          )}
        </div>
        {strict && (
          <p className="dlg-note dim">This market lets margin be added, and gives it back when the position closes.</p>
        )}

        <AmountField
          unit={quote}
          autoFocus
          value={amount}
          onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, '')); setError('') }}
          aria-label={adding
            ? `How much margin to add to this ${position.symbol} position`
            : `How much margin to take off this ${position.symbol} position`}
          placeholder="0.00"
        />

        {/* What is there to add, where the venue has said. Not a limit typed
            into the box for somebody: it is the figure the refusal would be
            about, so it is worth reading before the press rather than after. */}
        {adding && free != null && Number.isFinite(free) && (
          <p className="hint dim">Available <b>{fmt(free, 2)} {quote}</b></p>
        )}

        {/* The whole point of the dialog. Only where the ladder says what the
            maintenance margin is: an estimate of a liquidation price without
            one is a guess about the number that decides everything here. */}
        {moved > 0 && (
          <p className="dlg-note">
            Liquidation moves to <b>{fmt(moved, dp)} {quote}</b>, from {fmt(position.liq, dp)}.
            Hyperliquid works it at the mark price, so the figure it shows after
            the transfer can differ by a tick.
          </p>
        )}

        {beyondWallet && want > 0 && (
          <p className="hint dim">
            This position is holding {fmt(wallet, 2)} {quote}. Hyperliquid keeps back
            what the position needs to stay open, so the most it will release is
            less than that.
          </p>
        )}

        {error && <p className="form-error">{error}</p>}

        <div className="dlg-actions">
          <button type="button" className="dlg-btn" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            className="dlg-btn dlg-primary"
            disabled={sending || nothingToSend}
            aria-busy={sending || undefined}
          >
            {sending ? <><span className="spin" />Sending</> : 'Send to Exchange'}
          </button>
        </div>
    </Dialog>
  )
}

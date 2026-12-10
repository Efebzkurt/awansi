import { useEffect, useRef, useState } from 'react'
import Dialog from '../../../shared/ui/Dialog.jsx'
import { fmt } from '../../../shared/lib/format.js'
import { quoteOf, shownSymbol } from '../../../shared/lib/symbol.js'
import { restingAt } from './helpers.js'
import AmountField from '../../../shared/ui/AmountField.jsx'

/**
 * Set a target and a stop on an order that has not filled yet.
 *
 * A panel rather than an expanding row: the blotter is 220 pixels tall and
 * scrolls, and a form that pushed the rows below it down would move the row you
 * were aiming at out from under the pointer. Fixed to the viewport for the same
 * reason a tooltip is, the list clips its own overflow, and anything drawn
 * inside it would be cut off at the panel's edge.
 *
 * Blank means none: clearing both fields and saving withdraws the protection
 * rather than leaving whatever was there. That is the only way to say "no stop"
 * with two text boxes, and it is what the exchange call already means by zero.
 */
export function LevelEditor({ at, order, dp, onSave, onClose, busy }) {
  const [tp, setTp] = useState(at.tp > 0 ? String(at.tp) : '')
  const [sl, setSl] = useState(at.sl > 0 ? String(at.sl) : '')
  const ref = useRef(null)
  const first = useRef(null)

  useEffect(() => { first.current?.focus() }, [])

  const long = order.side === 'buy'

  // What the levels are measured from.
  //
  // The entry, on both tabs. A position's pnl is the distance from what it was
  // opened at, and an order that has not filled has nothing but the price it is
  // waiting at, which is the entry it is going to have. The mark is where the
  // market is now, which is a different question and is answered beside it
  // rather than used in the arithmetic: a target is worth what it is worth from
  // the entry, whatever the price does on the way there.
  const entry = at.basis || restingAt(order)
  const mark = at.mark || 0
  const qty = at.qty || 0

  // What a level would be worth if it filled, in the money the market settles
  // in. Signed the way the position is: for a long, a price above the entry is
  // a win, and for a short it is the other way round.
  const worth = (px) => {
    const v = Number(px)
    if (!isFinite(v) || v <= 0 || entry <= 0 || qty <= 0) return null
    const money = (long ? v - entry : entry - v) * qty
    return { money, pct: (money / (entry * qty)) * 100 }
  }
  const atTp = worth(tp)
  const atSl = worth(sl)

  // A position is protected as a whole; an order is protected as the position
  // it will become. The dialog says which, because "closes the position" is a
  // lie on a row that has not traded yet.
  const isPosition = at.mark > 0 || at.target != null

  // Which side of what a level has to sit on, for the placeholders. The mark on
  // a filled position and the entry on an order, the rule the server's
  // checkLevels enforces: after a fill a long's stop may be above its entry, so
  // long as it is below the market.
  const side = isPosition && mark > 0 ? mark : entry

  // What the levels are priced in. Read off the symbol, because a resting order
  // names a market and nothing else: there is no instrument in hand here. See
  // shared/lib/symbol.js, and prefer an instrument's own `quote` wherever there is one.
  const quote = quoteOf(order.symbol)

  const submit = (e) => {
    e.preventDefault()
    // Blank parses to zero, which is what the call means by "no level".
    onSave(order, { tp: Number(tp) || 0, sl: Number(sl) || 0 })
  }

  // Where it opens, measured rather than guessed.
  //
  // Upward from the button, because this panel is at the foot of the page and
  // upward is where the room is, then pulled back inside the window on both
  // axes, which is the part a fixed offset got wrong: the first version hung it
  // 96 pixels above the button and the send button fell off the bottom of the
  // screen. The height is only knowable after a paint, so it is read off the
  // element and the editor stays hidden for that one frame.
  return (
    // In the middle of the screen, over everything, rather than hung off the
    // button that opened it.
    //
    // It was a 188px popover pinned above its own row, which is the right shape
    // for a menu and the wrong one for a form: two prices to type, on a panel at
    // the foot of a long page, in a box small enough that the levels and the
    // market they belong to would not fit on one line together. A dialog in the
    // middle is also the only version that cannot be clipped by the list it was
    // opened from, that list scrolls sideways now, and an absolutely placed
    // child of a scroller is a child a scroller may cut in half.
    //
    // The terminal's own dialog, the one leverage opens in: a micro label and
    // the way out, the facts in the ticket's rows, the prices in the ticket's
    // boxes. It used to wear the landing page's card, and in the middle of the
    // terminal that read as a page from another product.
    <Dialog
      as="form"
      ref={ref}
      title={isPosition ? 'TP / SL for Position' : 'TP / SL for Order'}
      onClose={onClose}
      align="center"
      skin="ticket"
      className="tpsl-dialog"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      }}
    >
      {/* The facts this is decided against, as label and value. The market,
          what it was opened at, and what the venue prices it at now: the same
          three every exchange puts at the top of this dialog, in the same
          order, because they are what the two numbers below are typed in
          relation to. */}
      <div className="fig-rows">
        <div className="fig-row">
          <span className="dim">Market</span>
          <span className={long ? 'tpsl-long' : 'tpsl-short'}>
            {shownSymbol(order.symbol)} {long ? 'Long' : 'Short'}{order.leverage > 0 ? ` ${order.leverage}x` : ''}
          </span>
        </div>
        <div className="fig-row">
          <span className="dim">{isPosition ? 'Entry Price' : 'Resting At'}</span>
          <span>{fmt(entry, dp)} {quote}</span>
        </div>
        {mark > 0 && (
          <div className="fig-row">
            <span className="dim">Mark Price</span>
            <span>{fmt(mark, dp)} {quote}</span>
          </div>
        )}
      </div>

      <div className="tpsl-field">
        <label className="micro tpsl-tp" htmlFor="tpsl-tp">Take Profit</label>
        <AmountField
          id="tpsl-tp"
          ref={first}
          unit={quote}
          value={tp}
          onChange={(e) => setTp(e.target.value.replace(/[^0-9.]/g, ''))}
          /* The direction the level has to sit in, said as the placeholder
             rather than as a rule underneath: it is the question the empty
             box is asking, and it is only true of this side. */
          placeholder={long ? `above ${fmt(side, dp)}` : `below ${fmt(side, dp)}`}
        />
        {/* What happens, and what it is worth.
            The sentence is the whole of what a level does, which price the
            exchange watches, and what it fires when it gets there, and the
            figure at the end is the answer to the question the level is being
            set to ask. Measured from the entry rather than from the mark: it is
            what this trade makes, not what it makes from here. */}
        {atTp && (
          <p className="dlg-note tpsl-say">
            When the mark price reaches {fmt(Number(tp), dp)}, this closes {isPosition ? 'the position' : 'the filled order'} at
            market. Estimated PnL{' '}
            <b className={atTp.money >= 0 ? 'up' : 'down'}>
              {atTp.money >= 0 ? '+' : ''}{fmt(atTp.money, 2)} {quote}
              <em>{atTp.money >= 0 ? '+' : ''}{fmt(atTp.pct, 2)}%</em>
            </b>
          </p>
        )}
      </div>

      <div className="tpsl-field">
        <label className="micro tpsl-sl" htmlFor="tpsl-sl">Stop Loss</label>
        <AmountField
          id="tpsl-sl"
          unit={quote}
          value={sl}
          onChange={(e) => setSl(e.target.value.replace(/[^0-9.]/g, ''))}
          placeholder={long ? `below ${fmt(side, dp)}` : `above ${fmt(side, dp)}`}
        />
        {atSl && (
          <p className="dlg-note tpsl-say">
            When the mark price reaches {fmt(Number(sl), dp)}, this closes {isPosition ? 'the position' : 'the filled order'} at
            market. Estimated PnL{' '}
            <b className={atSl.money >= 0 ? 'up' : 'down'}>
              {atSl.money >= 0 ? '+' : ''}{fmt(atSl.money, 2)} {quote}
              <em>{atSl.money >= 0 ? '+' : ''}{fmt(atSl.pct, 2)}%</em>
            </b>
          </p>
        )}
      </div>

      {/* The two things about this that are not visible in the boxes: what an
          empty one means, and that these come off by themselves. Everything
          else the exchange will say in its own words at the moment it matters. */}
      <p className="dlg-warn tpsl-fine">
        Both levels are watched against the mark price and close at market. An empty
        box is no level, and clearing both removes the TP and SL.
      </p>

      <button type="submit" className="dlg-btn dlg-primary" disabled={busy}>
        {/* Named for what it puts on the book, written the way the title over
            this box writes it. */}
        Set TP / SL Order
      </button>
    </Dialog>
  )
}

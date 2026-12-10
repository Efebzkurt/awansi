import { fmt } from '../../../shared/lib/format.js'
import { Icon } from '../../../shared/ui/Icons.jsx'
import { restingAt, kindOf, placedAt } from './helpers.js'
import { VenueMark } from './VenueMark.jsx'
import { DATE_LOCALE } from '../../../shared/lib/format.js'
import { shownSymbol } from '../../../shared/lib/symbol.js'

export function OrderRow({ o, dp, levels, canProtect, onVenue, onEdit, onCancel, onHover, busy, tipFor }) {
  const long = o.side === 'buy'
  const px = restingAt(o)
  const filled = o.filled_qty > 0
  return (
    <div
      className={`ord-row ${long ? 'is-long' : 'is-short'}`}
      /* Pointing at a row lights the same order up on the chart. Both panels
         read from one live map, so the row and the mark are the same order,
         and this is what lets you find where one is waiting without reading a
         price off the list and hunting for it by eye. */
      onMouseEnter={() => onHover?.(o.venue_order_id || o.coid || '')}
      onMouseLeave={() => onHover?.('')}
    >
      <span className="ord-sym">
        <VenueMark venue={o.venue} symbol={o.symbol} onPick={onVenue} tipFor={tipFor} />
        {shownSymbol(o.symbol)}
      </span>
      {/* The side, as the word rather than an initial. It reads at a glance
          because it is coloured, and it reads at all because it is a word: the
          rail down the left of the row says the same thing in colour alone, and
          colour alone is not something to say it in. */}
      <span className={`ord-side ${long ? 'long' : 'short'}`}>{long ? 'BUY' : 'SELL'}</span>
      <span className="ord-kind dim">{kindOf(o)}</span>
      {/* The price it is waiting at, and, on a stop-limit, the price that
          starts the waiting. Two numbers that were one cell picking whichever
          it found first, which on the one order type that has both said nothing
          about where the other was. */}
      <span className="ord-px">
        {px > 0 ? fmt(px, dp) : '-'}
        {o.price > 0 && o.trigger_price > 0 && (
          <em className="ord-trg">trg {fmt(o.trigger_price, dp)}</em>
        )}
      </span>
      <span className="ord-qty">
        {/* A partial fill is the state most worth seeing here: half a position
            is on and the rest is still waiting, and the two need different
            decisions. Written as the fraction it is, 8 of 25, rather than
            as two separate numbers with "done" after them, which needed two
            lines and made that one row taller than every other. */}
        {/* A target or a stop that closes whatever is open when it fires
            carries no size of its own: the venue sends it with none, and a zero
            here read as a stop protecting nothing. It is the one that protects
            everything, so it says that. */}
        {o.close_position && !(o.qty > 0)
          ? <span className="dim">Whole Position</span>
          : <>
            {filled && <em className="ord-part">{fmt(o.filled_qty, 4)} / </em>}
            {fmt(o.qty, 4)}
          </>}
      </span>
      {/* What the filled part actually cost. The fraction beside this says how
          much of the order is on; without the average it does not say where,
          and a partial fill is precisely the order whose price you no longer
          know. Empty until something fills, because an order that has not
          traded has no average and a zero would read as one. */}
      <span className="ord-px dim">{o.avg_price > 0 ? fmt(o.avg_price, dp) : '-'}</span>
      {/* The bracket. Two places it can live and the row does not care which:
          a plan the entry carries, or orders of its own, which also appear as
          their own rows. `levels` has already
          reconciled the two, so this cell says what is actually protecting the
          order either way.

          An entry can be edited from here; a target, a stop or an exit cannot,
          because those orders *are* the protection and the thing to do with one
          is cancel it, which is the button already at the end of the row. */}
      {canProtect ? (
        <button
          className={`ord-levels ord-lev-edit ${levels.tp > 0 || levels.sl > 0 ? 'set' : ''}`}
          disabled={busy}
          onClick={(e) => onEdit(o, e.currentTarget.getBoundingClientRect())}
          aria-label={levels.tp > 0 || levels.sl > 0
            ? `Change the target and stop on this ${shownSymbol(o.symbol)} order`
            : `Set a target and stop on this ${shownSymbol(o.symbol)} order`}
          {...tipFor(levels.tp > 0 || levels.sl > 0
            ? 'Change the target and stop' : 'Set a target and stop')}
        >
          {levels.tp > 0 && <em className="up">TP <span className="lv-px">{fmt(levels.tp, dp)}</span></em>}
          {levels.sl > 0 && <em className="down">SL <span className="lv-px">{fmt(levels.sl, dp)}</span></em>}
          {/* Nothing resting yet. The pencil rather than the words: a column of
              "set tp / sl" reads as data on a row of figures, it is the widest
              thing in the cell and the only prose in it, so the rows with no
              protection shouted louder than the rows with some. The mark is
              quiet, it is the same one the rest of the terminal uses for
              "change this", and the button says the whole sentence to anything
              reading the page aloud. */}
          {levels.tp <= 0 && levels.sl <= 0 && (
            <Icon id="edit" size={13} className="ord-lev-add" />
          )}
        </button>
      ) : (
        <span className="ord-levels">
          {levels.tp > 0 && <em className="up">TP <span className="lv-px">{fmt(levels.tp, dp)}</span></em>}
          {levels.sl > 0 && <em className="down">SL <span className="lv-px">{fmt(levels.sl, dp)}</span></em>}
        </span>
      )}
      {/* When it was placed. The panel's whole reason for existing is in the
          note at the top of this file, "a limit from Tuesday fills on
          Thursday", and until now the row carried the order, the price and
          the size of that mistake without carrying the Tuesday. */}
      <span
        className="ord-when dim"
        {...(o.at_ms ? tipFor(new Date(o.at_ms).toLocaleString(DATE_LOCALE)) : {})}
      >
        {placedAt(o.at_ms)}
      </span>
      {/* The bin, not a cross.
          A cross is what closes a window, and most of the crosses on a screen
          mean "dismiss this view" rather than "undo this thing", on a row that
          sends an instruction to an exchange, that ambiguity is the wrong way
          round. The bin says the order goes away, which is exactly what
          cancelling one does: nothing traded, and there is nothing left of it
          to show.

          The word stays in the label and in the tip, a picture cannot say a
          verb. "Cancel" rather than "withdraw", which this used to say: the
          chart's right-click menu, the cross on the entry line and this bin are
          three ways to reach one instruction, and two words for it is one more
          thing to learn than the instruction has. */}
      <button
        className="ord-x"
        disabled={busy}
        aria-label="Cancel this order"
        onClick={() => onCancel(o)}
        {...tipFor('Cancel this order')}
      >
        <Icon id="trash" size={13} />
      </button>
    </div>
  )
}

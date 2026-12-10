import { emblemFor, nameOf } from '../../../shared/lib/venues.js'
import { CoinIcon } from '../../../shared/ui/CoinIcon.jsx'
import { dexOf, shownSymbol } from '../../../shared/lib/symbol.js'

/**
 * Which exchange this row is on.
 *
 * A market is a venue and a symbol together, never a symbol alone. So the mark
 * sits inside the market cell rather than in a column of its
 * own: it is half of the name, not a separate fact about the row.
 *
 * The alt text is the venue's own spelling of itself, which is what a screen
 * reader should say and is the one thing a logo cannot carry.
 */
export function VenueMark({ venue, symbol, coin, onPick, tipFor }) {
  const src = emblemFor(venue)
  const name = nameOf(venue)
  // The venue's own spelling of itself is the alt text, which is what a screen
  // reader should say. No `title`: the browser's own tooltip is a grey box in
  // the operating system's font, drawn over a panel built out of this
  // terminal's tokens, the same argument the symbol picker makes about a
  // native <select>. The tip below is ours.
  //
  // Given a `coin`, the trade history's rows, the mark is that coin's logo as
  // the watchlist draws it. A list of fills reads by what was traded, and the
  // exchange is the same one on nearly every row; it is still in the press's
  // label and tip below.
  const mark = coin
    ? <CoinIcon base={coin} dex={dexOf(symbol)} cls="ord-coin" size={14} />
    : src
    ? <img className="ord-venue" src={src} alt={name} />
    // An exchange the daemon supports before this list has heard of it. Its
    // initial, in the same box, rather than a row that silently loses the only
    // thing saying where the order is.
    : <span className="ord-venue ord-venue-none">{name || '?'}</span>

  if (!onPick) return mark

  // The mark is the way to the market, not only to the exchange. A row names a
  // venue and a symbol together, that pair is what a market is here, so the
  // press takes the charts, the ladder and the ticket to both. It stays live on
  // rows whose venue is already the selected one, because the symbol on them
  // usually is not.
  return (
    <button
      type="button"
      className="ord-venue-go"
      onClick={() => onPick(venue, symbol)}
      aria-label={`Chart ${shownSymbol(symbol)} on ${name}`}
      {...(tipFor?.(`Chart ${shownSymbol(symbol)} on ${name}`) || {})}
    >
      {mark}
    </button>
  )
}

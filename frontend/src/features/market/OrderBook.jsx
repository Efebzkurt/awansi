// The depth: the ladder or the book, whichever is chosen, and how coarsely its
// prices are banded.
//
// It sat on top of the ticket in one column beside the charts. It is a widget of
// its own now, put wherever the reader wants it, while the ticket stays with the
// chart it sizes orders for. Its controls sit under the widget's tab, above the
// rows they change: the market it reads, the view, and the band width.
//
// The two halves are exported apart for the phone, which lays the book out
// beside the ticket rather than in a widget.

import Book from './Book.jsx'
import Dom from '../ticket/Dom.jsx'
import Picker from '../../shared/ui/Picker.jsx'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'
import { fmt } from '../../shared/lib/format.js'
import { mkey } from './keys.js'
import PairSelect from '../../shared/ui/PairSelect.jsx'

/** The ladder or the book, and the band width both are grouped into. */
export function DepthControls({ depth, setDepth, groups, groupIdx, setGroupIdx, tipFor }) {
  return (
    <div className="depth-tabs">
      {[['dom', 'DOM'], ['book', 'Book']].map(([k, name]) => (
        <button
          key={k}
          className={`dtab ${depth === k ? 'on' : ''}`}
          onClick={() => setDepth(k)}
          aria-pressed={depth === k}
        >
          {name}
        </button>
      ))}
      {/* Hung from its right edge: this sits at the end of the row with the
          panel edge a few pixels beyond it, and a left-hung menu opens off the
          side of the terminal. */}
      <Picker
        className="sel-btn sel-sm"
        align="right"
        variant="nums"
        value={Math.min(groupIdx, groups.length - 1)}
        onChange={setGroupIdx}
        label="Group prices into bands this wide"
        options={groups.map((g, i) => ({ value: i, label: fmt(g.step, g.dp) }))}
        tipFor={tipFor}
      />
    </div>
  )
}

/**
 * The rows themselves.
 *
 * Whether these two can be drawn at all yet: the bands they are cut into are
 * multiples of the venue's tick, and until the instrument list has arrived
 * there is no tick. The ladder would fall back to a tenth, which on a market
 * trading at 0.0012 puts every level in the same band at a price of zero.
 */
export function DepthView({ account, depthSymbol, quotesBySym, instBySym, booksBySym, depth, group }) {
  const key = mkey(account.venue, depthSymbol)
  const book = booksBySym[key]
  const quote = quotesBySym[key]
  const ready = instBySym[depthSymbol]?.tick_size > 0
  return depth === 'dom' ? (
    <Dom
      ready={ready}
      bids={book?.bids || []}
      asks={book?.asks || []}
      quote={quote}
      /* 13 bids, 13 asks and the touch between them: the same count the book
         shows, on rows of the same height, so switching views does not move
         anything under it. */
      rows={27}
      step={group.step}
      dp={group.dp}
      /* Remounted per symbol: the ladder is anchored to a price, and BTC's
         anchor is nowhere near a market trading at $0.6. */
      key={depthSymbol}
    />
  ) : (
    <Book
      ready={ready}
      bids={book?.bids || []}
      asks={book?.asks || []}
      quote={quote}
      rows={13}
      step={group.step}
      dp={group.dp}
    />
  )
}

/** The order book as a widget of the terminal. */
export default function OrderBook({ frame, ...props }) {
  // Inside the widget rather than on its tab, on a row of its own above the
  // view and the band width: the tab is the widget's handle and its frame,
  // and the market is the first question the rows answer. The book's own,
  // not the chart's, see PairSelect.
  const pair = (
    <PairSelect
      symbol={props.depthSymbol}
      onPick={props.setDepthSymbol}
      venue={props.account.venue}
      watch={props.watch}
      label="change the book's market"
      link={props.bookLink}
      locked={props.pairLocked}
      onPress={props.onPair}
    />
  )
  return (
    <WidgetFrame {...frame} className="wf-book">
      <div className="wf-pane">
        {pair}
        <DepthControls {...props} />
        <DepthView {...props} />
      </div>
    </WidgetFrame>
  )
}

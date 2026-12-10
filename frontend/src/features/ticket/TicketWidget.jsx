// The order ticket, as a widget of the terminal.
//
// It was a column inside the chart widget, against the charts' right edge. It
// is its own widget now, beside the chart rather than in it, so a desk with
// two charts does not read as if the ticket belonged to one of them, and it
// can be put on either side of the chart or past the book.
//
// Like the chart, it cannot be closed or added: every entry is aimed on a
// chart and sized here, so it is on screen whenever a chart is, which is
// always. It has no full screen of its own either. A ticket alone on the
// screen trades nothing; the chart's full screen takes the ticket with it,
// see App's chart onFull.
//
// Which market it trades is its own, picked at its head like the book's, and
// never moved by pressing a chart. Only ever one of the charts' pairs, though,
// with no way to widen the list: see ticketMarket in App.

import { LiveTicket } from '../market/live.jsx'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'
import PairSelect from '../../shared/ui/PairSelect.jsx'

export default function TicketWidget({ frame, ticketProps }) {
  const p = ticketProps
  const pair = (
    <PairSelect
      className="tk-pair"
      symbol={p.activeSymbol}
      onPick={p.setTicketSymbol}
      venue={p.account.venue}
      watch={p.watch}
      only={p.ticketPairs}
      label="change the ticket's market, one of the charts' pairs"
    />
  )
  return (
    <WidgetFrame {...frame} className="wf-ticket">
      {/* `.side` is what the ticket's surface is written against, see
          ticket-surface.css. */}
      <div className="side tk-col">
        <LiveTicket {...ticketProps} pair={pair} />
      </div>
    </WidgetFrame>
  )
}

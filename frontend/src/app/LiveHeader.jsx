// The header, with the worst venue reading on screen.
//
// A status frame comes in for every charted market about once a second. It
// used to be App's state, so each one re-rendered the desk to change a word in
// the header that is usually not even drawn. The header reads it from the
// market store here instead, and the report of a feed going stale goes with
// it. See useStaleReport.
//
// `as` is the header to draw, the desk's or the phone's; everything else it is
// given goes to that header unchanged.

import { useSlice } from '../features/market/store.js'
import { useStaleReport } from './hooks/useStaleReport.js'

export default function LiveHeader({ as: Header, panes, venueRef, send, ...props }) {
  const statusBySym = useSlice('status')
  const worstStatus = useStaleReport({
    panes, statusBySym, venueRef, online: props.online, silentMs: props.silentMs, send,
  })
  return <Header {...props} worstStatus={worstStatus} />
}

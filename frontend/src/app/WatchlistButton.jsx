// The watchlist, opened from its button at the top right.
//
// It was a widget on the desk, a column beside the book that took its width
// whether or not anybody was reading it. It is something looked at between
// trades, so it waits behind a button and opens over the desk, under the
// button, the way the other panels in the header do. A press anywhere else or
// Escape puts it away; picking a market from it leaves it open, so a row of
// them can be looked through one after another.

import { useRef, useState } from 'react'
import IconButton from '../shared/ui/IconButton.jsx'
import FloatPanel from '../shared/ui/FloatPanel.jsx'
import { Icon } from '../shared/ui/Icons.jsx'
import { LiveWatchlist } from '../features/market/live.jsx'

// As wide as the column it was by default, which is wide enough for the logos.
export const WATCH_PANEL_W = 372

export default function WatchlistButton({ watchProps, tipFor }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef(null)
  const close = () => setOpen(false)
  return (
    <span ref={anchor} className="watch-anchor">
      <IconButton
        toggle
        on={open}
        onClick={() => setOpen((o) => !o)}
        label="Watchlist"
        tip={open ? 'Hide watchlist' : 'Watchlist'}
        tipFor={tipFor}
        aria-haspopup="dialog"
        icon={<Icon id="markets" size={14} stroke={2} />}
      />
      {open && (
        <FloatPanel anchorRef={anchor} side="below" onClose={close} className="watch-panel" label="Watchlist">
          <LiveWatchlist {...watchProps} frame={{ id: 'watchlist', onClose: close }} width={WATCH_PANEL_W} />
        </FloatPanel>
      )}
    </span>
  )
}

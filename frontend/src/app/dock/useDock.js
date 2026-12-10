import { useStored } from '../../shared/lib/useStored.js'
import { dockFromLegacy, normalizeDock } from './dock.js'

const DOCK_KEY = 'tb.dock.v1'
// Whether the watchlist's column was open, from before it was a widget. Read
// once, for a browser that has no dock saved yet, so the screen it had is the
// screen it gets.
const LEGACY_WATCH_KEY = 'tb.watch.v1'

function legacy() {
  try {
    return dockFromLegacy(localStorage.getItem(LEGACY_WATCH_KEY) !== 'off')
  } catch {
    return dockFromLegacy(true)
  }
}

/** The row of widgets, kept in this browser. See dock.js. */
export function useDock() {
  return useStored(
    DOCK_KEY,
    (s) => {
      if (!s) return legacy()
      try { return normalizeDock(JSON.parse(s)) } catch { return legacy() }
    },
    (d) => JSON.stringify(d),
  )
}

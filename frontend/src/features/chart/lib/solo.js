import { useCallback, useEffect, useState } from 'react'

/**
 * One chart of several on the screen, while the chart widget fills it.
 *
 * Full screen on the chart widget takes the whole layout with it, four charts
 * at four times the size. Each of them then has a full screen button of its
 * own, and pressing one puts the others away and gives that chart the screen;
 * pressed again, the layout is back. The browser's full screen is not asked
 * for again: it is already the desk's, and this only decides which panes it
 * shows.
 *
 * Not kept past full screen. Leaving it brings the layout back as it was, and
 * coming back in starts from the layout too, not from a chart picked last time.
 */
export function useSoloPane(fullScreen, panes) {
  const [chosen, setChosen] = useState(null)
  useEffect(() => {
    if (!fullScreen) setChosen(null)
  }, [fullScreen])
  const toggle = useCallback((id) => setChosen((c) => (c === id ? null : id)), [])
  return { id: soloOf(fullScreen, chosen, panes), toggle, can: !!fullScreen && panes.length > 1 }
}

/**
 * The pane on the screen alone, or null for the whole layout.
 *
 * Null outside full screen, with one chart (it is alone already), and once the
 * chosen chart is gone from the layout, so a pane closed or a layout changed
 * under it never leaves the screen showing nothing.
 */
export function soloOf(fullScreen, chosen, panes) {
  if (!fullScreen || chosen == null || panes.length < 2) return null
  return panes.some((p) => p.id === chosen) ? chosen : null
}

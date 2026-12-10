import { CATALOGUE } from './catalogue.js'

// The indicators the user starred, kept across sessions.
//
// In localStorage rather than threaded through the app: a favourite is a fact
// about this dialog, not about a chart. Which indicators are *drawn* is per
// pane and belongs to the workspace; which ones you tend to reach for is one
// list that follows you whichever pane you opened this from.
const FAV_KEY = 'tb.indicators.favs.v1'

export function loadFavs() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAV_KEY) || '[]')
    // Keys that are no longer in the catalogue are dropped rather than kept.
    // This is a file the user can edit, and a favourite naming an indicator
    // that does not exist would head a section with nothing under it.
    const known = new Set(CATALOGUE.map((c) => c.key))
    return new Set((Array.isArray(raw) ? raw : []).filter((k) => known.has(k)))
  } catch {
    return new Set()
  }
}

export function saveFavs(favs) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify([...favs]))
  } catch {
    /* private mode; the stars last as long as the page does */
  }
}

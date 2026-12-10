// The saved arrangement of the terminal: panes, layout and watchlist.

import { send, authFetch } from './session.js'

/** The stored arrangement, as the raw response. */
export function fetchWorkspace() {
  return authFetch('/api/workspace')
}

/** Replace the stored arrangement. */
export function saveWorkspace(snapshot) {
  return send('/api/workspace', { method: 'PUT', body: snapshot })
}

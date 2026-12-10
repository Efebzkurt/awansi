// Whose terminal this is.

import { authFetch } from './session.js'

/** The terminal's account as the daemon sees it, or none on --auth=none. */
export function fetchMe() {
  return authFetch('/api/me')
}

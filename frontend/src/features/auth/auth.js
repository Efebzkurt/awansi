// Whose terminal this is.
//
// There is no sign-in. The daemon runs on the owner's own machine, answers
// only on loopback, and attaches its one account to every request, so this
// only asks it who that is. A daemon started with --auth=none has no account
// and answers authed: false, and the terminal shows market data only.

import { useCallback, useEffect, useState } from 'react'
import { fetchMe } from '../../shared/api/me.js'

// The shape before the first answer arrives, and whenever the daemon has no
// account, so callers never branch on undefined.
const ANON = {
  authed: false,
  user: null,
  venue: '',
  // Whether this daemon has an account at all.
  accounts: false,
}

/**
 * useMe reports the terminal's account.
 *
 * No account is a normal answer, not an error: the terminal draws public
 * market data either way, so a failed fetch degrades to that rather than
 * blocking the first paint.
 */
export function useMe() {
  const [me, setMe] = useState(ANON)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const r = await fetchMe()
      if (!r.ok) throw new Error(String(r.status))
      const j = await r.json()
      setMe({ ...ANON, ...j })
      return j
    } catch {
      // The daemon is down or answered something unexpected. Marked as not
      // having been told: nobody answering is not the same as being told there
      // is no account, and the arrangement on screen is not handed over on it.
      // See shared/lib/owned.js.
      setMe({ ...ANON, unsure: true })
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  return { me, loading, refresh }
}

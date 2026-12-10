import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchHistory } from '../../shared/api/history.js'

// The history tabs' data: one kind, one venue, one range, a page at a time.
//
// The server answers with the rows it can vouch for and a list of notices for
// what it cannot, and both are kept exactly as they came. Nothing here fills a
// gap or guesses at one: a range the archive has not finished reading is shown
// as not finished, and a failure is shown as a failure rather than as an
// account that did nothing.

/** The picker's ranges. Rolling, ending now, the way the exchange's own are. */
export const RANGES = [
  { id: '1d', label: '1D', ms: 24 * 60 * 60 * 1000 },
  { id: '1w', label: '1W', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '1m', label: '1M', ms: 30 * 24 * 60 * 60 * 1000 },
  { id: '3m', label: '3M', ms: 90 * 24 * 60 * 60 * 1000 },
]

// While the first read is still going, the tab asks again this often. The
// daemon is reading from the exchange in the background, and the tab should
// fill in when it is done rather than wait for somebody to click.
const READING_POLL_MS = 5000

// How long after a fill or a finished order the tab asks again. The exchange
// takes a moment to list a trade it has just reported on the stream, and asking
// in the same instant reads a history that does not have it yet.
const PULSE_DELAY_MS = 2500

// While the server says a newer read is under way, the tab asks again this
// often, and no more than PENDING_TRIES times in a row: a read that is taking
// longer than that is a slow exchange, and the "as of" beside the picker is
// already saying how old the rows are.
const PENDING_POLL_MS = 2000
const PENDING_TRIES = 15

const EMPTY = { rows: [], notices: [], covered: null, symbols: [], next: '', pending: false, paged: false, loading: false, error: '', loaded: false }

// `range` is one of RANGES by id, rolling and ending now, or a window of days
// picked on the dates, { from, to } in ms; a picked end later than now is read
// as now.
//
// `fixed`, when given, is a window of its own, { from, to } in ms, read in
// place of the range: the profile's calendar asks for one day's trades this way.
export function useHistory(kind, { venue, range, fixed = null, symbol = '', active, pulse }) {
  const [state, setState] = useState(EMPTY)
  const [loadingMore, setLoadingMore] = useState(false)
  // As numbers, so a caller building a new object each render does not ask again.
  const fixedFrom = fixed?.from || 0
  const fixedTo = fixed?.to || 0
  // Each load is numbered, and an answer to anything but the latest is dropped:
  // switching from 3M to 1D while the first is in flight must not leave the 3M
  // rows under the 1D label.
  const seq = useRef(0)
  const span = useRef({ from: 0, to: 0 })
  const asked = useRef('')
  // Every range this tab has been answered for, so going back to one shows it
  // at once and refreshes it underneath rather than starting from nothing.
  // Kept for as long as the panel is: a reload starts clean.
  const cache = useRef(new Map())
  const tries = useRef(0)

  const load = useCallback(async () => {
    if (!venue) return
    const n = ++seq.current
    const picked = range && typeof range === 'object' ? range : null
    const ms = RANGES.find((r) => r.id === range)?.ms ?? RANGES[1].ms
    const to = fixedTo || (picked ? Math.min(picked.to, Date.now()) : Date.now())
    const from = fixedTo ? fixedFrom : picked ? picked.from : to - ms
    span.current = { from, to }
    // A different question replaces the old answer at once, with this range's
    // own last answer if there is one and the skeleton if not. Keeping the 3M
    // rows on screen while 1D is read would show them under the 1D label; a
    // refresh of the same range keeps its rows, which are still true, until the
    // new ones land.
    const which = fixedTo ? `${fixedFrom}-${fixedTo}` : picked ? `${picked.from}-${picked.to}` : range
    const key = `${kind}:${venue}:${which}:${symbol}`
    const fresh = asked.current !== key
    asked.current = key
    if (fresh) tries.current = 0
    const held = cache.current.get(key)
    setState((s) => (fresh
      ? (held ? { ...held, loading: true, error: '' } : { ...EMPTY, loading: true })
      : { ...s, loading: true, error: '' }))
    try {
      const page = await fetchHistory(kind, { venue, symbol, from, to })
      if (n !== seq.current) return
      const next = {
        rows: page.rows || [],
        notices: page.notices || [],
        covered: page.covered || null,
        symbols: page.symbols || [],
        next: page.next || '',
        pending: !!page.pending,
        paged: false,
        loading: false,
        error: '',
        loaded: true,
      }
      cache.current.set(key, next)
      setState(next)
    } catch (err) {
      if (n !== seq.current) return
      setState((s) => ({ ...s, loading: false, error: String(err.message || err), loaded: true }))
    }
  }, [kind, venue, range, fixedFrom, fixedTo, symbol])

  // The next page continues the same range, not a new one ending later: the
  // rows already on screen were read against that end, and moving it would
  // shift the list under them.
  const more = useCallback(async () => {
    if (!state.next || loadingMore) return
    const n = seq.current
    setLoadingMore(true)
    try {
      const page = await fetchHistory(kind, { venue, symbol, ...span.current, cursor: state.next })
      if (n !== seq.current) return
      setState((s) => {
        const next = { ...s, rows: [...s.rows, ...(page.rows || [])], next: page.next || '', paged: true }
        cache.current.set(asked.current, { ...next, loading: false })
        return next
      })
    } catch (err) {
      if (n !== seq.current) return
      setState((s) => ({ ...s, error: String(err.message || err) }))
    } finally {
      setLoadingMore(false)
    }
  }, [kind, venue, symbol, state.next, loadingMore])

  useEffect(() => {
    if (active) load()
  }, [active, load])

  // Only while the first read is under way. Polling on anything that shows
  // routinely would ask the exchange again every few seconds for as long as the
  // tab is open.
  const reading = state.notices.some((x) => x.code === 'reading')
  useEffect(() => {
    if (!active || !reading || state.loading) return undefined
    const t = setTimeout(load, READING_POLL_MS)
    return () => clearTimeout(t)
  }, [active, reading, state.loading, load])

  // A newer read is under way at the exchange: ask again once it has had a
  // moment, a bounded number of times.
  useEffect(() => {
    // Not once somebody has loaded more: a refresh is a first page, and
    // landing it would take away the pages they asked for.
    if (!active || !state.pending || state.loading || state.paged) return undefined
    if (tries.current >= PENDING_TRIES) return undefined
    const t = setTimeout(() => { tries.current += 1; load() }, PENDING_POLL_MS)
    return () => clearTimeout(t)
  }, [active, state.pending, state.loading, state.paged, load])

  // Keyed on the pulse alone. Read through refs, so that switching the range
  // or the tab, which the effects above already answer, does not also schedule
  // a second read here.
  const latest = useRef({ active, load, paged: false })
  latest.current = { active, load, paged: state.paged }
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return undefined }
    if (!latest.current.active || latest.current.paged) return undefined
    tries.current = 0
    const t = setTimeout(() => latest.current.load(), PULSE_DELAY_MS)
    return () => clearTimeout(t)
  }, [pulse])

  // `span` is the window last asked for, which the dates beside the picker
  // fall back on while the server has not vouched for one.
  return { ...state, span: span.current, loadingMore, more, reload: load }
}

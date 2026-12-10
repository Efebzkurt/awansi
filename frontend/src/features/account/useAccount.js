// The account half of the terminal: what you have, where, and what the
// exchange has said about it.
//
// Everything here is a mirror. Positions, orders, fills and balances all
// originate in a frame the server forwarded from the venue's private stream,
// nothing in this file decides that an order filled or a stop was hit. The
// chart draws the market; the exchange says what happened to your money, and
// those are different claims with different evidence.
//
// This is now the only source of positions in the terminal. The browser used to
// keep a second set of its own, simulated fills, marked against the live book
// and drawn on the same chart in the same colours, and the two were told
// apart by a badge in the corner. They are gone. A position on this chart is a
// position on an exchange, or it is not drawn.
//
// One hook rather than fifteen more useStates in App.jsx. App is already the
// store for the market side and that works; this is the point where a second
// cluster of state, read by the header, the ticket and two dialogs at once,
// stops paying for prop-drilling.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as api from '../../shared/api/account.js'
import { addFill, applyOrder, applyPosition, fillToast, noticeToast, orderIsDone, orderKey } from './reduce.js'
import { mergeSeeded, seedFromLedger } from './select.js'
import { entryMoveQuiet, levelLegQuiet } from '../ticket/levels.js'
import * as orderApi from '../../shared/api/orders.js'
import { demoFrames } from '../../shared/api/demo.js'
import { demoPreview } from '../../shared/api/session.js'
import { collateralFor, venueWorth } from '../../shared/lib/money.js'
import { nameOf, DEFAULT_VENUE } from '../../shared/lib/venues.js'
import { useToasts, TOAST_MS } from './useToasts.js'
import { LEGS_QUIET_MS, announceOrder, SETTLE_MS } from './announce.js'
import { recallLeverage, rememberLeverage } from './leverageMemory.js'
import { useOrderActions } from './useOrderActions.js'
import { useVenueSettings } from './useVenueSettings.js'
import { useHyperliquidAccount } from './hyperliquid/useHyperliquidAccount.js'
import { goneFromList } from './select.js'

const EMPTY = Object.freeze({})

// Venues whose balance is left out of the total: Propr's money is the firm's,
// simulated. The header writes the selected one's figure under the total
// instead. See Balance.
const APART = new Set(['propr'])

// The exchange a signed-out visitor is shown, when the daemon has not said.
const FALLBACK_VENUE = DEFAULT_VENUE

/**
 * @param me who is signed in, from useMe.
 */
export function useAccount(me) {
  // Keyed by venue, because the header sums across all of them and the ticket
  // reads one. A single flat object would make "which exchange is this from?"
  // a question the UI could get wrong.
  const [balances, setBalances] = useState(EMPTY)
  const [streams, setStreams] = useState(EMPTY)
  // Keyed by `${venue}:${symbol}`, the same market on two exchanges is two
  // positions, and merging them would show one wrong number.
  const [positions, setPositions] = useState(EMPTY)
  const [orders, setOrders] = useState(EMPTY)
  // The same orders for a callback that must not be rebuilt on every frame: what
  // a TP or SL was before it was sent, so the toast can say what changed.
  const ordersRef = useRef(EMPTY)
  useEffect(() => { ordersRef.current = orders }, [orders])
  const [fills, setFills] = useState([])
  const [connections, setConnections] = useState([])
  // Whether the list above is the server's answer. Empty before it arrives
  // means nothing yet, and empty after means no exchange is connected; the
  // prompt to connect one must only ever act on the second.
  const [connectionsKnown, setConnectionsKnown] = useState(false)
  const [supported, setSupported] = useState([])
  // The fee connecting Hyperliquid asks the wallet to approve, as the server
  // lists it ("0.02%"), or empty when this deployment charges none. Shown
  // before the press that approves it.
  const [fee, setFee] = useState('')
  // The address this daemon's signed requests leave from, which is the one a
  // key should be pinned to at the exchange. Empty when the server has not
  // worked its own address out; the dialog then says nothing about it.
  const [venue, setVenueState] = useState('')
  // Per-symbol leverage ceilings, which need a signature to read. Empty until
  // an exchange is connected; the size control falls back to whatever the
  // public instrument list said.
  const [levLimits, setLevLimits] = useState(EMPTY)
  // The ladders behind those ceilings: how big a position may be at each
  // multiplier, per symbol. Not remembered between sessions like the ceilings
  // are, it is a few hundred times larger and nothing is sized from it before
  // the round trip lands.
  const [levTiers, setLevTiers] = useState(EMPTY)
  // How each market on the selected venue is margined, cross or isolated, as
  // the venue reports it. Empty until an exchange is connected, and empty on a
  // venue that has no such setting, which the control reads as nothing to show.
  const [marginTypes, setMarginTypes] = useState(EMPTY)
  // Each market's leverage, as the venue has it set, from the same reply. Per
  // market, because there is no account-wide leverage.
  const [leverages, setLeverages] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  // Where each connected account is read from the venue itself, as the daemon
  // said on the account_source frame. See hyperliquid/stream.js.
  const [sources, setSources] = useState(EMPTY)

  // The venue the terminal is pointed at.
  //
  // Named rather than left empty when nobody has chosen one. It used to be the
  // empty string for a signed-out visitor, and every reader of it carried its
  // own fallback to one exchange, which worked for the chart, whose fallback is
  // the same, and left the account half of the terminal pointed at an exchange
  // called nothing. The daemon says which exchange it serves by default, and
  // that is the answer.
  useEffect(() => {
    setVenueState(me.venue || me.default || FALLBACK_VENUE)
  }, [me.venue, me.default])

  const { toasts, toast, dismiss, retoast, announceOnce } = useToasts()

  // The toast each order's fills are adding up in, by venue and order id, and
  // until when that toast is on screen. See addFill.
  const fillToasts = useRef(new Map())

  // The orders this tab believes are on the book, by the key the map uses.
  //
  // Kept beside the state rather than read out of it because the answer is
  // needed the instant a frame arrives, and a state updater does not run then.
  // What it decides is whether a cancellation is news: reconciliation settles
  // rows the exchange forgot days ago, and those must not arrive as a burst of
  // toasts about orders nobody has thought about since.
  const liveKeys = useRef(new Set())

  // When this tab opened, and how long after that an order arriving for the
  // first time is history rather than news.
  //
  // A tab starts knowing nothing. The venue's first pass over its open orders
  // therefore arrived as `!known` on every one of them, and each announced
  // itself as freshly accepted: refresh the page with three orders resting and
  // three "Order Accepted" toasts came up for orders placed hours ago.
  //
  // `known` cannot catch this on its own, that is the point of it, and it
  // does catch the case it was written for, which is the reconcile pass thirty
  // seconds later or a socket that dropped and came back, both of which report
  // orders this tab is already holding. What it cannot catch is the first pass,
  // when there is nothing to have been holding.
  //
  // Nor can the frame's own timestamp: `at_ms` is stamped by the server when
  // the frame is emitted, not when the order was created, so the pass that
  // re-reports a week-old order stamps it with now. And the stream has no
  // marker for where a snapshot ends, the reconcile pass emits open orders as
  // ordinary order events, the same shape a new one arrives in.
  //
  // So it is the tab's own age that decides. In the first few seconds of a
  // session an order this tab has never seen is one that was already there;
  // after that, it is one that has just appeared. Placing an order inside the
  // window still says so, place() announces the venue's own reply on the same
  // dedupe key, which is the toast that would have won the race anyway.
  const openedAt = useRef(Date.now())

  // When this tab first held each order, by its key. An order the venue's own
  // list no longer has is taken off the screen, see goneFromList, but only
  // once this tab has held it a while: one placed a moment ago is not on a
  // list the venue sent a moment ago.
  const seenAt = useRef(new Map())

  // The orders this tab saw end or fill, waiting to be told to the daemon,
  // which asks the venue about each: the ledger follows, and a filled entry
  // gets its bracket. Batched by venue over a moment, so a fill and the order
  // ending with it go as one request.
  const seenQueue = useRef(new Map())
  const seenTimer = useRef(null)
  const reportSeen = useCallback((v, o) => {
    // Only this terminal's orders: they carry the client id it gave them. One
    // placed in the venue's own app has nothing in the ledger to follow it.
    if (!o?.coid) return
    let q = seenQueue.current.get(v)
    if (!q) seenQueue.current.set(v, (q = new Map()))
    q.set(o.coid, { venue_order_id: o.venue_order_id || '', coid: o.coid })
    if (seenTimer.current) return
    seenTimer.current = setTimeout(() => {
      seenTimer.current = null
      const all = seenQueue.current
      seenQueue.current = new Map()
      for (const [venue, list] of all) {
        api.reportObserved(venue, [...list.values()].slice(0, 20)).catch(() => {
          // The daemon finds out on its next pass, or from the entry watcher.
        })
      }
    }, 400)
  }, [])

  // Markets with a TP or SL change on its way to the venue, or just answered.
  // The legs that change places and withdraws come back down the stream, and
  // the change's own toast already says what they did. See levelLegQuiet.
  const settingLevels = useRef(new Map())

  // Mark a TP or SL change on one market as out, and hand back what marks it
  // answered. Counted rather than flagged: a second change sent before the first
  // is answered must not have its legs announced when the first one lands.
  const hushLegs = useCallback((v, symbol) => {
    const key = `${v}:${symbol}`
    const quiet = settingLevels.current
    const q = quiet.get(key) || { out: 0, until: 0 }
    quiet.set(key, { ...q, out: q.out + 1 })
    return () => {
      const cur = quiet.get(key) || { out: 1, until: 0 }
      quiet.set(key, { out: Math.max(0, cur.out - 1), until: Date.now() + LEGS_QUIET_MS })
    }
  }, [])

  // Markets with an amendment on its way to the venue, or just answered. On a
  // venue that cannot move a conditional order the amendment is a withdrawal
  // and a placement, and both come back down the stream as news. See
  // entryMoveQuiet.
  const movingEntry = useRef(new Map())

  // The same counter as hushLegs, on the other map, and counted for the same
  // reason: two drags in flight must not let the first answer un-quiet the
  // second one's frames.
  const hushEntry = useCallback((v, symbol) => {
    if (!v || !symbol) return () => {}
    const key = `${v}:${symbol}`
    const quiet = movingEntry.current
    const q = quiet.get(key) || { out: 0, until: 0 }
    quiet.set(key, { ...q, out: q.out + 1 })
    return () => {
      const cur = quiet.get(key) || { out: 1, until: 0 }
      quiet.set(key, { out: Math.max(0, cur.out - 1), until: Date.now() + LEGS_QUIET_MS })
    }
  }, [])

  /**
   * Say why an action did not happen.
   *
   * `action` is the thing to do about it, {label, onClick}, and when there
   * is one the toast carries the button rather than the alarm colour. A red
   * sentence about a missing exchange is a complaint; a button that connects one
   * is the same sentence with the fix attached, and the reader does not have to
   * work out where to go. What stays red is what nobody can act on from here:
   * a venue's refusal, a size that was never set.
   */
  const notice = useCallback((message, action) => {
    toast(action ? { kind: 'note', title: message, action } : { kind: 'error', title: message })
  }, [toast])

  /**
    * The one gate, in front of everything that needs an account.
    *
    * With no account it says so, once, for every feature: each that wrote
    * that branch for itself wrote a slightly different version of it; this
    * is that branch, once.
    *
    * `to` is the errand in the infinitive: "set the chart colours" makes
    * "This terminal has no account to set the chart colours with."
    *
    * Reports whether it stopped anything, so a caller with checks of its own
    * left to make can return on it.
    */
  const gate = useCallback(({ to } = {}) => {
    if (!me.authed) {
      // A daemon started with --auth=none has no account to act with.
      notice(`This terminal has no account to ${to || 'trade'} with. Start it with --auth=local.`)
      return true
    }
    return false
  }, [me.authed, notice])

  /**
   * Ask every connected venue for its balance again, now.
   *
   * The socket already keeps these current on the reconcile tick, so this is not
   * how the number stays right, it is for the moment after you have moved money
   * on the exchange itself and want the header to agree without waiting. `fresh=1`
   * makes the daemon go to the venue rather than answer from the reading it
   * already has; see Hub.Balances.
   */
  const refreshBalances = useCallback(async () => {
    try {
      const r = await api.fetchBalances()
      if (!r.ok) return
      const j = await r.json()
      if (!Array.isArray(j.balances)) return
      setBalances((cur) => {
        const next = { ...cur }
        for (const b of j.balances) if (b?.venue) next[b.venue] = b
        return next
      })
    } catch {
      // Left alone on purpose: the figure on screen is the last one the venue
      // gave us, and replacing it with nothing because one request failed is
      // strictly worse than showing it a minute longer.
    }
  }, [])

  /** Fold one server frame into account state. Called from App's message switch. */
  const onMessage = useCallback((m) => {
    switch (m.t) {
      case 'balance':
        if (m.balance) setBalances((p) => ({ ...p, [m.venue]: m.balance }))
        break

      case 'account':
        if (m.account) setStreams((p) => ({ ...p, [m.venue]: m.account }))
        break

      case 'account_source':
        // Where to read this account from the venue itself. The daemon sends
        // nothing else about balances, positions, orders or fills any more.
        if (m.source) setSources((p) => ({ ...p, [m.venue]: m.source }))
        break

      case 'open_orders': {
        // The venue's whole list of what rests on one of its exchanges. An
        // order held here that the list no longer has ended while nobody
        // heard: taken off, and told to the daemon so the ledger follows.
        const gone = goneFromList(ordersRef.current, m.venue, m.dex || '', m.ids || [],
          seenAt.current, Date.now())
        if (!gone.length) break
        for (const k of gone) {
          liveKeys.current.delete(k)
          reportSeen(m.venue, ordersRef.current[k])
        }
        setOrders((p) => {
          const next = { ...p }
          for (const k of gone) delete next[k]
          return next
        })
        break
      }

      case 'position':
        if (!m.position) break
        setPositions((p) => applyPosition(p, m.venue, m.position))
        break

      case 'order': {
        if (!m.order) break
        const o = m.order
        const key = orderKey(m.venue, o)
        // Whether this tab already thought the order was live, decided before
        // the state updater runs, which is later, and too late to tell.
        //
        // Asked before the set is touched rather than while it is being
        // touched. Adding and reporting true in one expression made 'known'
        // mean "not finished" on every frame that was not a closure, which is
        // no question at all, and the toast that depends on it then treated
        // the reconcile pass's frame for a resting order as a fresh
        // acknowledgement. See announceOrder.
        const known = liveKeys.current.has(key)
        if (orderIsDone(o.status)) liveKeys.current.delete(key)
        else liveKeys.current.add(key)
        if (!seenAt.current.has(key)) seenAt.current.set(key, Date.now())
        // Read before the frame is applied, which takes a finished order out.
        const held = ordersRef.current[key] || null
        setOrders((p) => applyOrder(p, m.venue, o))
        // An end or a fill is the daemon's cue to look: see reportSeen.
        if (orderIsDone(o.status) || o.filled_qty > 0) reportSeen(m.venue, { ...held, ...o, coid: o.coid || held?.coid })
        // `quiet` is the first list on a connection: what was already resting,
        // whenever the socket happened to open.
        announceOrder(o, toast, announceOnce, known,
                      m.quiet || Date.now() - openedAt.current < SETTLE_MS,
                      levelLegQuiet(settingLevels.current, m.venue, o, Date.now(), held)
                      || entryMoveQuiet(movingEntry.current, m.venue, o, Date.now()))
        break
      }

      case 'fill': {
        if (!m.fill) break
        setFills((p) => [m.fill, ...p].slice(0, 60))
        // One toast per order, however many trades it filled in. A later fill
        // of an order whose toast is still up adds to that toast rather than
        // raising another. See addFill.
        const now = Date.now()
        for (const [k, held] of fillToasts.current) {
          if (held.until <= now) fillToasts.current.delete(k)
        }
        const key = m.fill.venue_order_id ? `${m.venue}:${m.fill.venue_order_id}` : ''
        const held = key ? fillToasts.current.get(key) : null
        if (held) {
          held.sum = addFill(held.sum, m.fill)
          retoast(held.id, fillToast(held.sum, nameOf(m.venue)))
        } else {
          const sum = addFill(null, m.fill)
          const id = toast(fillToast(sum, nameOf(m.venue)))
          if (key) fillToasts.current.set(key, { id, sum, until: now + TOAST_MS })
        }
        break
      }

      case 'notice': {
        // Something the daemon did on the account's behalf, or could not do:
        // a bracket refused when its entry filled is a position without a stop.
        const t = noticeToast(m.notice, nameOf(m.venue))
        if (t) toast(t)
        break
      }

      case 'auth':
        // The account went away under a tab left open: the daemon no longer
        // finds its row, which is a database reset or replaced. The socket
        // stays, it still carries public market data, but the account half is
        // gone, and a reload asks the daemon for the account it has now.
        if (m.auth && !m.auth.authed) {
          setBalances(EMPTY); setPositions(EMPTY); setOrders(EMPTY); setSources(EMPTY)
          liveKeys.current.clear()
          toast({ kind: 'error', title: 'Account Unavailable', detail: 'Reload the page to trade' })
        }
        break

      default:
        break
    }
  }, [toast, retoast, reportSeen, announceOnce])

  // The dev server's demo account (shared/api/demo.js): its frames are folded
  // in once, as if the private stream had sent them, and the socket's own
  // account frames are left out. The socket carries no token in demo, so what
  // it would say is a guest's "signed out", which would clear the demo away.
  const demo = import.meta.env.DEV && demoPreview()
  const onMessageRef = useRef(onMessage)
  useEffect(() => { onMessageRef.current = onMessage }, [onMessage])
  useEffect(() => {
    if (!demo) return
    let alive = true
    demoFrames().then((frames) => {
      if (alive) for (const m of frames) onMessageRef.current(m)
    })
    return () => { alive = false }
  }, [demo])
  const onStream = useCallback((m) => { if (!demo) onMessage(m) }, [demo, onMessage])

  // The account itself, read from the venue by this tab. Never in the demo,
  // whose account is made up.
  useHyperliquidAccount(demo ? EMPTY : sources, onStream)

  const refreshConnections = useCallback(async () => {
    if (!me.authed) { setConnections([]); setConnectionsKnown(false); return }
    try {
      // authFetch, not fetch: authority is a bearer token now, and a plain
      // fetch sends no Authorization header at all, this would 401 for every
      // signed-in user and the connect dialog would show no exchanges.
      const r = await api.fetchExchanges()
      if (!r.ok) return
      const j = await r.json()
      setConnections(j.connected || [])
      setSupported(j.supported || [])
      setFee(j.fee || '')
      setConnectionsKnown(true)
    } catch {
      // Offline or the daemon restarted. The next action retries; there is
      // nothing useful to show for a failed list.
    }
  }, [me.authed])

  useEffect(() => { refreshConnections() }, [refreshConnections])

  /**
   * Seed the live orders from the ledger.
   *
   * The private stream is the authority on what is resting, and it arrives
   * within a second of connecting, so this is not about being first. It is
   * about the two fields the stream cannot carry: our own row id, and the
   * bracket on an order placed where the venue keeps brackets on the order
   * rather than beside it. Both are ours, both survive a reload only here, and
   * the frame handler merges the venue's view over the top rather than
   * replacing it.
   *
   * Terminal orders are dropped on the way in. The ledger holds every order
   * ever placed and this map is only what is live.
   */
  useEffect(() => {
    if (!me.authed) { setOrders(EMPTY); return }
    let alive = true
    ;(async () => {
      try {
        const r = await orderApi.listOrders()
        if (!r.ok || !alive) return
        const j = await r.json()
        const { seed, keys } = seedFromLedger(j.orders)
        for (const k of keys) {
          // Seeded orders count as known, so a cancel that arrives for one of
          // them is announced like any other.
          liveKeys.current.add(k)
          if (!seenAt.current.has(k)) seenAt.current.set(k, Date.now())
        }
        setOrders((p) => mergeSeeded(p, seed))
      } catch {
        // The stream still brings the orders themselves. What is lost is the
        // ledger's half of them until the next reload, and a failed seed is
        // not worth saying anything about.
      }
    })()
    return () => { alive = false }
  }, [me.authed])

  // The real leverage ceiling, once there is a key to ask with.
  //
  // The public instrument list already carries the ceilings, so this only
  // ever raises a ceiling, never lowers one.
  //
  // Once. This effect existed twice, character for character, on the same
  // dependencies, so every sign-in and every venue change sent two signed
  // requests to the venue for one answer, and the venue charges weight for both.
  // Confirmed against a page load in production, which asked for the limits
  // twice and got the same 200 twice.
  useEffect(() => {
    if (!me.authed || !venue) { setLevLimits(EMPTY); setLevTiers(EMPTY); return }
    let alive = true
    // What this venue said last time, while it is being asked again. The ladders
    // are the previous venue's until the answer lands, so they go now.
    const known = recallLeverage(venue)
    if (known) setLevLimits(known)
    setLevTiers(EMPTY)
    ;(async () => {
      try {
        const r = await api.fetchLeverage(venue)
        if (!r.ok) return
        const j = await r.json()
        if (alive && j.limits && Object.keys(j.limits).length) {
          setLevLimits(j.limits)
          rememberLeverage(venue, j.limits)
        }
        if (alive && j.tiers) setLevTiers(j.tiers)
      } catch {
        // The public ceiling stands. Nothing useful to show for a failed lookup.
      }
    })()
    return () => { alive = false }
  }, [me.authed, venue])

  // How each market on this venue is margined, which needs a signature too.
  //
  // Nothing remembered between sessions, unlike the ladder above. A leverage
  // ceiling is a property of the market and changes when the venue revises its
  // risk limits; this is a property of the account and changes whenever
  // somebody flips it, here or in Hyperliquid's own app. A remembered value would
  // be the control confidently showing the wrong one of two words.
  useEffect(() => {
    if (!me.authed || !venue) { setMarginTypes(EMPTY); setLeverages(EMPTY); return }
    let alive = true
    ;(async () => {
      try {
        const r = await api.fetchMarginTypes(venue)
        if (!r.ok) return
        const j = await r.json()
        if (alive) {
          setMarginTypes(j.modes || EMPTY)
          setLeverages(j.leverages || EMPTY)
        }
      } catch {
        // The control shows nothing rather than a guess.
      }
    })()
    return () => { alive = false }
  }, [me.authed, venue])

  // One market's mode and leverage, asked for when it is charted.
  //
  // The reading above knows a market only from a position, so a flat one had
  // neither: no margin mode control, and a leverage that stayed in this browser.
  // Flat is the one state a venue lets the mode change in, so the control was
  // hidden exactly where it could act. Merged rather than replaced, so a reply
  // that crosses the full reading takes nothing out of it.
  //
  // Dropped if the venue changed while it was asked: the terminal opens on the
  // default venue until /api/me names the chosen one, and an answer about the
  // first merged into the second showed one exchange's setting on another.
  const venueNow = useRef(venue)
  useEffect(() => { venueNow.current = venue }, [venue])
  const readSetting = useCallback(async (symbol) => {
    if (!me.authed || !venue || !symbol) return
    try {
      const r = await api.fetchMarginTypes(venue, symbol)
      if (!r.ok) return
      const j = await r.json()
      if (venueNow.current !== venue) return
      setMarginTypes((prev) => ({ ...prev, ...(j.modes || {}) }))
      setLeverages((prev) => ({ ...prev, ...(j.leverages || {}) }))
    } catch {
      // The control shows nothing rather than a guess.
    }
  }, [me.authed, venue])

  const {
    bindSocket, connect, connectWith, verify, chooseAccount, disconnect, setVenue,
    setLeverage, setMarginType,
  } = useVenueSettings({
    me, toast, refreshConnections,
    setBusy, setBalances, setVenueState, setLeverages, setMarginTypes,
  })

  const { place, cancel, amendOrder, closePosition, adjustMargin, protect, protectOrder } = useOrderActions({
    toast, dismiss, announceOnce, notice, hushLegs, hushEntry,
    setOrders, setPositions, ordersRef,
  })


  // The header's two figures. Total across every connected exchange, and the
  // selected one beside it.
  //
  // A venue that could not be read contributes nothing rather than a zero that
  // looks like a reading, and the header says which one it lost.
  // Every collateral asset on every venue, which is what the server sums for
  // /api/balances too. See venueWorth for why that is addition and not a
  // conversion.
  const total = useMemo(
    () => Object.entries(balances).reduce(
      // Propr's money is the firm's, simulated: never added to the real. See APART.
      (sum, [v, b]) => sum + (b.error || APART.has(v) ? 0 : venueWorth(b)), 0,
    ),
    [balances],
  )

  const connectedVenues = useMemo(
    () => connections.filter((c) => c.status === 'ok').map((c) => c.venue),
    [connections],
  )

  // Whether what is on screen for the selected exchange is current.
  //
  // Its own value rather than a detail inside the balance, because five
  // different places need to ask it and every one of them was getting it
  // slightly wrong: the header only marked a figure stale when more than one
  // exchange was connected, which is to say never, for most people.
  //
  // A venue with no stream state yet is not stale, it is not connected at
  // all, which the connect dialog is already saying.
  //
  // Stale means the figures are not being refreshed, and nothing else. It used
  // to mean that or the live socket being down, which are different things: the
  // account is polled over signed requests every thirty seconds whether or not
  // the socket is up, so a dropped socket costs latency and not accuracy. On
  // 2026-09-03 that put a red STALE over a balance the server was explicitly
  // reporting as current (`stale: false`) for hours, because one private pump
  // had wedged and `connected` never came back.
  const stale = useMemo(() => {
    const s = venue ? streams[venue] : null
    if (!s) return false
    return !!s.stale
  }, [streams, venue])

  return {
    venue, setVenue, connections, connectionsKnown, supported, connectedVenues, fee,
    balances, total, apart: APART, streams, positions, orders, fills, stale, refreshBalances,
    toasts, toast, dismiss, busy, notice, levLimits, levTiers,
    gate,
    connect, connectWith, verify, chooseAccount, disconnect, place, cancel, amendOrder, closePosition, protect, protectOrder,
    // The margin behind one isolated position, which is neither an order nor a
    // setting: it moves the liquidation price and leaves the trade alone.
    adjustMargin,
    refreshConnections, onMessage: onStream, bindSocket,
    // How each market is margined, as the venue reports it, and the setter for
    // one market.
    marginTypes, setMarginType,
    // Each market's leverage as the venue has it, and the setter for one.
    leverages, setLeverage,
    // Both of the above for one market, read from the venue. See readSetting.
    readSetting,
    // The whole balance for the selected exchange, which is what the header
    // draws and what names this venue.
    selected: balances[venue] || null,
    // What the ticket sizes against, which is not the same question any more.
    //
    // A function rather than a value because the answer depends on the symbol
    // on screen, and this hook does not know it: four panes can be on four
    // markets, each drawing its own quote asset's line of the balance. The
    // sheet is already here, so the lookup costs nothing and asking the server per symbol would put a signed request
    // between choosing a market and seeing what is available on it.
    collateral: (quote, dex = '') => collateralFor(balances[venue] || null, quote, dex),
  }
}

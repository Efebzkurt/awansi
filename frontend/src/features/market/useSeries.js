// Everything the market pushes, and the history behind it.
//
// One socket, and the store every frame off it lands in: the quotes, the books,
// the funding, the tape, the per-pane candle series, and the status the server
// sends when a venue's own connection has a hole in it. Plus the REST history
// that fills in what a socket cannot, a series starts where the subscription
// started, and a chart needs what happened before that.
//
// The store, not this hook's state, because App calls this hook and every
// frame would otherwise re-render the whole desk. See store.js.
//
// It moved out of App.jsx whole, because the two halves cannot be separated:
// the socket writes the series on every candle and the pager writes it on
// every page, and a hook that owned one of those would be a second owner of the
// same state. The comments moved with it; the reasoning about frame ordering,
// about what a gap is and about why the loader is not keyed on the series is
// the point of the file.
//
// What it does not own is the account. Account frames are handed straight to
// the account hook, which is why accountRef comes in: the socket handler must
// reach the current one without being rebuilt on every balance tick.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadSymbols } from '../../shared/api/market.js'
import { symbolOnVenue } from '../../shared/lib/symbol.js'
import { useTerminal, fetchCandles } from './ws.ts'
import { fromHistory, fromRangeBars, applyBar, barsSkipped, prepend } from './series.ts'
import { positionsFor } from '../account/select.js'
import { mkey } from './keys.js'
import { mergeTape } from './tape.js'
import { createMarketStore } from './store.js'
import { DEFAULT_VENUE } from '../../shared/lib/venues.js'

// Frames that belong to the account rather than the market. Routed straight to
// the account hook so the chart's reducer never has to know about them.
const ACCOUNT_FRAMES = new Set(['order', 'fill', 'position', 'balance', 'account', 'auth', 'notice', 'account_source'])

// mk keys the market state a frame belongs to.
//
// Venue and symbol, not symbol alone: the same symbol on two exchanges is two
// markets with two books and two prices, and keyed by symbol alone a switch
// would draw the new venue's name over the
// old venue's ladder until the first frame arrived, and the book would be a
// merge of both until then.
const mk = (m) => `${m.venue || DEFAULT_VENUE}:${m.symbol}`

// One request's worth of history, and how many of them a pane will ever hold.
//
// The server clamps the first number to what the venue serves in one round trip,
// 5000 on Hyperliquid, so asking for 1500 gets as much as one page needs
// without the browser knowing the figure. The cap is what stops a chart somebody keeps dragging
// from holding a year of one-minute bars: ten pages is fifty-two days at five
// minutes, which is further back than a perpetual is usually read.
const PAGE_BARS = 1500

// A live candle this many bars past the newest one is a hole worth fetching the
// history for, and a pane asks at most once a HOLE_RETRY_MS. One bar is left
// alone: a quiet market skips a minute with nothing traded in it, and REST has
// no candle for it either, so asking would only fetch the same gap again.
const HOLE_BARS = 2
const HOLE_RETRY_MS = 60_000

// Whether a timeframe is a range span rather than a clock interval.
//
// "100r" is a bar that closes once price has covered a hundred of the
// instrument's ticks. The two kinds of chart differ in more than their label:
// a range series has no fixed step, gets no history from /api/candles because
// no venue publishes range candles, and cannot page backwards for the same
// reason. Each of those is a branch below, and this is what they branch on.
const isRange = (tf) => /^[1-9][0-9]*r$/.test(String(tf || ''))

const MAX_PAGES = 10

// The sub the book needs of its own, or null when a chart already holds its
// market. The book and the quote are per market, not per timeframe, so any
// pane on the symbol is already bringing them in.
export function bookSub(panes, bookSymbol) {
  if (!bookSymbol || panes.some((p) => p.symbol === bookSymbol)) return null
  return { symbol: bookSymbol, tf: '1m' }
}

// History for a pane.
function candles(tf, limit, symbol, venue, end = 0) {
  return fetchCandles(tf, limit, symbol, venue, end)
}

// The markets that want the mark board's record because no feed brings it:
// every position nobody is charting, and the funding widget's market unless a
// chart or the book already holds a feed on it. Exported for the test.
export function marksWanted(panes, positions, bookSymbol, fundingSymbol) {
  const fed = new Set(panes.map((p) => p.symbol))
  if (bookSub(panes, bookSymbol)) fed.add(bookSymbol)
  const want = positions.map((p) => p.symbol)
  if (fundingSymbol) want.push(fundingSymbol)
  return [...new Set(want)].filter((s) => s && !fed.has(s))
}

export function useSeries({
  account, accountRef, panes, bookSymbol, watch, venueRef, setBuild,
  tapeSymbol = '', fundingSymbol = '',
}) {
// Everything the market pushes lands in this store rather than in this hook's
// state, so a frame re-renders the widget that draws it and not App, which
// calls this. See store.js. One per terminal, for as long as it is open.
const [store] = useState(createMarketStore)

// The setters below write the store the way their useState setters wrote
// state, a value or an updater, so the handler and the effects read as they
// always did. Each slice is the same object it was, keyed the same way. Stable
// like those setters were, since the store never changes.
//
// Keyed by venue and symbol: book, quote and status are properties of the
// market, so two panes showing BTCUSDT share them rather than each holding a
// copy.
const setQuotesBySym = useCallback((u) => store.set('quotes', u), [store])
// What a perpetual costs to hold, per venue and symbol. Public market
// data like the quote, and kept the same way: last frame wins.
const setFundingBySym = useCallback((u) => store.set('funding', u), [store])
// The trades widget's prints, newest first, and the market they are on. One
// market at a time: the widget reads one. tapeWant is the market asked for
// last, so a frame still on its way from the market before is not drawn under
// the new one's name. See tape.js.
const setTape = useCallback((u) => store.set('tape', u), [store])
const tapeWant = useRef('')
// The watchlist's live prices, keyed by symbol. Pushed rather than polled,
// see the note on the watch message below.
const setTickersBySym = useCallback((u) => store.set('tickers', u), [store])

// Keyed by pane id: each pane draws its own series, because two panes on the
// same symbol at different timeframes are two different series. The pager and
// the hole check read what each pane is drawing straight off the store, which
// is always the newest, without being rebuilt every time a candle arrives.
const setSeriesByPane = useCallback((u) => store.set('series', u), [store])
const seriesNow = () => store.get('series')
// Asks for a pane's history again, set beside the repair effect below. A ref
// so the socket handler, built once, can reach it.
const holeRef = useRef(null)

// The rest of the per-market state.
const setBooksBySym = useCallback((u) => store.set('books', u), [store])
const setStatusBySym = useCallback((u) => store.set('status', u), [store])
// The market list is not pushed and changes when the exchange does, so it is
// state, and App re-renders when it lands.
const [instBySym, setInstBySym] = useState({})
// Which exchange instBySym was read from. The list arrives a moment after a
// switch, and until it does instBySym is still the last exchange's.
const [instListVenue, setInstListVenue] = useState(null)

// The panes' interests, as the server wants them. Held in a ref as well so
// the socket handler can read them without being rebuilt on every change.
//
// The venue is part of a pane's identity. Without it, switching exchange
// leaves loadedRef believing the series is current, and the chart keeps
// drawing the old venue's candles under the new venue's name.
//
// From venueRef rather than account.venue: the socket handler below is built
// once, and account.venue in its closure was the '' of the first render for
// as long as the tab stayed open. Every frame from Hyperliquid was then taken
// for another exchange's, so a range chart there never drew and no chart
// there took a live candle.
const paneKey = (p) => `${venueRef.current || DEFAULT_VENUE}|${p.symbol}|${p.tf}`
const panesRef = useRef(panes)
panesRef.current = panes

const onMessage = useCallback((m) => {
  // The account half first. These frames all originate in something an
  // exchange said, and none of them touch the chart's state.
  if (ACCOUNT_FRAMES.has(m.t)) {
    accountRef.current?.onMessage(m)
    return
  }
  switch (m.t) {
    case 'hello':
      // Which build is answering. Kept from the frame rather than baked into
      // the bundle: the bundle and the daemon are shipped together, and it is
      // the daemon that knows what commit it was cut from.
      if (m.version) setBuild(m.version)
      if (m.auth) accountRef.current?.onMessage(m)
      return
    case 'book':
      if (m.symbol) setBooksBySym((b) => ({ ...b, [mk(m)]: { bids: m.bids || [], asks: m.asks || [] } }))
      return
    case 'quote':
      if (m.symbol && m.quote) setQuotesBySym((q) => ({ ...q, [mk(m)]: m.quote }))
      return
    case 'funding':
      if (m.symbol && m.funding) setFundingBySym((f) => ({ ...f, [mk(m)]: m.funding }))
      return
    case 'marks':
      // The mark on positions nobody is charting, off the daemon's mark board.
      // Merged over what was held rather than replacing it: these carry no
      // interval_h, and a market that was on a chart a moment ago still has one.
      if (!m.marks?.length) return
      setFundingBySym((f) => {
        const next = { ...f }
        for (const x of m.marks) {
          const key = mkey(m.venue, x.symbol)
          next[key] = { ...next[key], ...x }
        }
        return next
      })
      return
    case 'trades': {
      // The trades widget's prints the tab has not had yet, oldest first.
      const key = m.symbol ? mk(m) : ''
      if (!key || key !== tapeWant.current || !m.trades?.length) return
      setTape((t) => ({ key, prints: mergeTape(t.key === key ? t.prints : [], m.trades) }))
      return
    }
    case 'status':
      if (m.symbol && m.status) setStatusBySym((s) => ({ ...s, [mk(m)]: m.status }))
      return
    case 'tickers': {
      // Replaced wholesale rather than merged. The server sends every row
      // it has a price for on every frame, so a symbol missing from one is
      // a symbol the venue has gone quiet on, and merging would keep the
      // last price it ever had on screen as though it were current.
      if (!m.tickers) return
      const by = {}
      for (const t of m.tickers) by[t.symbol] = t
      setTickersBySym(by)
      return
    }
    case 'snapshot':
      if (m.symbol && m.status) setStatusBySym((s) => ({ ...s, [mk(m)]: m.status }))
      if (m.symbol && m.quote) setQuotesBySym((q) => ({ ...q, [mk(m)]: m.quote }))
      if (m.symbol && m.funding) setFundingBySym((f) => ({ ...f, [mk(m)]: m.funding }))
      if (m.symbol && (m.bids || m.asks)) {
        setBooksBySym((b) => ({ ...b, [mk(m)]: { bids: m.bids || [], asks: m.asks || [] } }))
      }
      break // fall through to the bar, which a snapshot also carries
    case 'candle':
      break
    default:
      return
  }

  // A range snapshot carries the history with it, because there is nowhere
  // else for it to come from.
  //
  // Handled before the guard below rather than after: a feed that has folded
  // two hundred bars but has no print in flight sends those bars with no
  // forming candle at all, and the guard would drop the whole chart.
  //
  // It replaces rather than merges. These are the bars the daemon holds for
  // this exact span, numbered from its own sequence, so a pane that already
  // had some is being handed the same ones with more in front, and folding
  // them in one at a time would do the same work through a slower path.
  if (m.t === 'snapshot' && m.bars && m.bars.length && m.symbol && m.interval) {
    const skey = `${m.venue || DEFAULT_VENUE}|${m.symbol}|${m.interval}`
    const stargets = panesRef.current.filter((p) => paneKey(p) === skey)
    if (stargets.length) {
      setSeriesByPane((prev) => {
        const next = { ...prev }
        let changed = false
        for (const p of stargets) {
          // Only if the pane is showing this market. A snapshot can land
          // after the user has moved the pane on.
          //
          // A pane with no series yet is not that case, and must not be
          // skipped: stargets is already filtered to panes whose paneKey is
          // this snapshot's, and the seed below is a separate effect, so a
          // snapshot that beats it would otherwise be dropped, leaving the
          // chart to rebuild itself one live print at a time.
          if (prev[p.id] && prev[p.id].key !== skey) continue
          const s = fromRangeBars(m.bars, m.symbol, m.lead || null)
          s.key = skey
          next[p.id] = s
          changed = true
        }
        return changed ? next : prev
      })
    }
  }

  if (!m.bar || !m.symbol || !m.interval) return

  // A frame carries the venue, symbol and timeframe it belongs to, so it
  // lands in every pane showing that market, and in none of the others.
  // Without this the second chart would draw the first chart's prices.
  //
  // All three parts, and the venue is not optional: paneKey names it too, and
  // building this key without it matched no pane at all. Every chart loaded
  // its history over REST and then never moved, while the book and the
  // watchlist, which key on venue and symbol, carried on updating beside
  // it. It also drops a frame still in flight from the venue the user just
  // switched away from, rather than drawing it under the new venue's name.
  const key = `${m.venue || DEFAULT_VENUE}|${m.symbol}|${m.interval}`
  const targets = panesRef.current.filter((p) => paneKey(p) === key)
  if (!targets.length) return

  // A candle bars past the newest one is a hole: the ones between never
  // arrived, and applyBar is about to fill them flat. See holeRef below.
  for (const p of targets) {
    const s = seriesNow()[p.id]
    if (s && s.key === key && barsSkipped(s, m.bar) >= HOLE_BARS) holeRef.current?.(p.id)
  }

  setSeriesByPane((prev) => {
    let changed = false
    const next = { ...prev }
    for (const p of targets) {
      const s = prev[p.id]
      // Ignore frames that arrive for a pane whose series has not loaded, or
      // has already moved on to another symbol.
      if (!s || s.key !== key) continue
      const applied = applyBar(s, m.bar, !!m.final)
      applied.key = key
      next[p.id] = applied
      changed = true
    }
    return changed ? next : prev
  })
  // Empty on purpose, and it is what makes the socket handler stable: accountRef
  // and panesRef are refs for exactly this, paneKey reads them, and setBuild is a
  // useState setter. A handler rebuilt on every balance tick would re-register
  // the socket at the rate the account changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [])

const { online, silentMs, send } = useTerminal(onMessage)

// Connecting a key happens over HTTP; the streams it should open belong to
// this socket. No dependency array on purpose, send is rebuilt every render
// and all this does is keep a ref pointing at the current one.
useEffect(() => { account.bindSocket(send) })

// Tick sizes, so a pane on a $0.000012 symbol does not print two decimals.
// Asked again on every change of exchange: the lists are not the same, and a
// ticket rounding to the last exchange's tick is a ticket the next one refuses.
const instVenue = account.venue || ''
useEffect(() => {
  let alive = true
  loadSymbols(instVenue)
    .then((list) => {
      if (!alive) return
      const by = {}
      for (const s of list) by[s.symbol] = s
      setInstBySym(by)
      setInstListVenue(instVenue)
    })
    .catch(() => {})
  return () => { alive = false }
}, [instVenue])

// Tell the server the whole set whenever it changes. Sending the full set
// rather than deltas means a reconnect re-establishes everything by replaying
// one message, and the server diffs it anyway.
//
// The book's market rides along when no chart is on it. The book is a widget
// with its own pair, and the depth only arrives off a feed something holds.
// The timeframe is the cheapest one a feed folds anyway; its candles land in
// no pane, because no pane has that key. See bookSub.
const subsKey = `${panes.map(paneKey).sort().join(',')}|${bookSub(panes, bookSymbol) ? bookSymbol : ''}`
useEffect(() => {
  if (!online) return
  const subs = panes.map((p) => ({ symbol: p.symbol, tf: p.tf, venue: venueRef.current }))
  const extra = bookSub(panes, bookSymbol)
  if (extra) subs.push({ ...extra, venue: venueRef.current })
  send({ t: 'subs', subs })
}, [online, subsKey, send]) // eslint-disable-line react-hooks/exhaustive-deps

// And the watchlist, the same way.
//
// Its own message rather than more entries in `subs`, because the two ask
// for different things. A sub opens a feed, a socket, a book, an
// aggregator per timeframe, and there are at most four. A watch is a
// lookup against the all-market board the daemon already holds, so twenty
// rows cost twenty map reads and hold nothing open.
//
// Three things go on the list, and the last two are not optional.
//
// The watchlist is what the panel shows. Every charted symbol and every open
// position are on it as well, because this list is also what the server
// prices orders against: it sizes from the last trade it has actually
// received, and it refuses an order on a market nothing is feeding rather
// than sizing against a price from minutes ago. A symbol charted but not
// watched was exactly that case, the order came back refused, and nothing
// on screen explained why.
//
// A saved row names the market it was saved on, BTCUSDT, and is priced on this
// exchange as the same base asset in this exchange's own contract, see
// symbolOnVenue. The row itself is left as it was saved.
const watched = useMemo(
  () => [...new Set([
    ...(watch || []).map((r) => symbolOnVenue(r.symbol, instBySym) || r.symbol),
    ...panes.map((p) => p.symbol),
    ...positionsFor(account.positions, account.venue).map((p) => p.symbol),
  ])].filter(Boolean),
  [watch, panes, account.positions, account.venue, instBySym],
)
// The venue is part of the key as well as of the message: switching exchange
// has to re-register the whole list against the other board, or the prices
// keep arriving from the exchange that was left behind.
const watchKey = `${account.venue}|${watched.join(',')}`
useEffect(() => {
  if (!online) return
  send({ t: 'watch', watch: watched, venue: venueRef.current })
}, [online, watchKey, send]) // eslint-disable-line react-hooks/exhaustive-deps

// And the mark on every open position whose market is not on a chart.
//
// A position's PnL is priced at the mark, and the account stream only sends a
// position when the position changes. A chart's feed sends its market's mark
// every second; this is the same for the rest, off a board the daemon holds a
// market on only while some tab has a position there. Sent empty when there is
// none, which lets go of what was held. See feed.NewMarkBoard.
//
// The funding widget's market rides on the same list when nothing else brings
// its record in: the mark board's frame is the venue's whole asset context,
// open interest and the oracle included. See marksWanted.
const unmarked = useMemo(
  () => marksWanted(panes, positionsFor(account.positions, account.venue), bookSymbol, fundingSymbol),
  [panes, account.positions, account.venue, bookSymbol, fundingSymbol],
)
const marksKey = `${account.venue}|${unmarked.join(',')}`
useEffect(() => {
  if (!online) return
  send({ t: 'marks', marks: unmarked, venue: venueRef.current })
}, [online, marksKey, send]) // eslint-disable-line react-hooks/exhaustive-deps

// The trades widget's market, held on the daemon's watchlist board, and empty
// when the widget is not on the desk, which lets go of it. Sent again on a
// reconnect, through online, and answered first with everything the daemon
// holds on the market. The list starts empty on a change rather than showing
// the last market's prints under the new name, and on every new connection
// too: that may be a daemon restarted, numbering its prints from one again,
// and whose first frame is its whole tape anyway.
const tapeKey = tapeSymbol ? `${account.venue || DEFAULT_VENUE}:${tapeSymbol}` : ''
useEffect(() => {
  tapeWant.current = tapeKey
  if (!online) {
    setTape((t) => (t.key === tapeKey ? t : { key: tapeKey, prints: [] }))
    return
  }
  // The same state back when the tape is already empty on this market. A new
  // object every time is a render every time, and with a send that is not
  // stable (the tests' stub) that render re-ran this effect without end.
  setTape((t) => (t.key === tapeKey && !t.prints.length ? t : { key: tapeKey, prints: [] }))
  send({ t: 'tape', symbol: tapeSymbol, venue: venueRef.current })
}, [online, tapeKey, send]) // eslint-disable-line react-hooks/exhaustive-deps

// Load history for any pane that does not have the series it should.
//
// Deliberately not keyed on the series. That object changes on every
// incoming candle, so an effect depending on it re-runs at 15 Hz, and the
// first version cancelled its own in-flight fetch on every re-run, which
// meant a pane whose neighbour was printing never finished loading. The two
// refs track what is loaded and what is in flight instead, so the effect only
// fires when the set of panes actually changes.
const loadedRef = useRef(new Map())
const loadingRef = useRef(new Set())
// How far back each pane has paged, whether it is mid-request, and whether
// the venue has run out of history. Keyed by pane and reset when a pane
// changes market.
const pagingRef = useRef(new Map())

// Bumped by the repair effect below to send this one round again after it has
// dropped what a pane thought it had loaded. Declared here rather than beside
// that effect because a dependency array is evaluated during render, and one
// naming a `const` from further down the function reads it before it exists.
const [repairTick, setRepairTick] = useState(0)

useEffect(() => {
  for (const p of panes) {
    const key = paneKey(p)
    const tag = `${p.id}:${key}`
    if (loadedRef.current.get(p.id) === key || loadingRef.current.has(tag)) continue

    loadingRef.current.add(tag)
    // Drop the old series first. Keeping it would draw the previous symbol's
    // prices under the new symbol's name until the fetch returned.
    //
    // Only when the pane has actually moved. A refetch that is repairing the
    // market already on screen keeps its candles until the new ones land, so
    // a chart being repaired does not blink to empty first.
    setSeriesByPane((prev) => {
      if (!prev[p.id] || prev[p.id].key === key) return prev
      const next = { ...prev }
      delete next[p.id]
      return next
    })

    // A range chart starts empty and is filled by the socket.
    //
    // Not a limitation being worked around, there is genuinely nothing to
    // fetch. No venue publishes range candles, so the only ones in existence
    // are the ones the daemon folded, and those ride in on the snapshot the
    // subscription triggers. Asking /api/candles would return an empty list
    // and a round trip.
    if (isRange(p.tf)) {
      loadingRef.current.delete(tag)
      loadedRef.current.set(p.id, key)
      // Paging back is marked done at birth: there is no older page and
      // nothing to ask for one from.
      pagingRef.current.set(p.id, { key, pages: 1, done: true, busy: false })
      setSeriesByPane((prev) => {
        // Empty only if this pane has nothing for this market yet.
        //
        // For a timed chart, arriving here means a fetch is about to replace
        // what is on screen. For a range chart there is no fetch: its bars
        // exist only in the daemon's aggregator, and the only copy this
        // browser will ever be sent is the snapshot. So writing an empty
        // series over a full one does not start a reload, it throws the chart
        // away, and the pane then rebuilds itself one live print at a time,
        // which is the single candle this used to draw.
        //
        // It is the repair effect that made that reachable. Every reconnect
        // and every closed gap forgets each loaded pane and sends this round
        // again, so a range pane that had its history was wiped by the very
        // path meant to restore it. Resubscribing brings a fresh snapshot
        // anyway, which is what actually repairs a range chart.
        if (prev[p.id]?.key === key) return prev
        // Another chart already on this market at this span: its bars, not
        // an empty chart. The snapshot comes once per feed, when the daemon
        // first opens it, and a second chart on a feed already open adds
        // nothing to the subscriptions, so no snapshot is sent for it. It
        // waited for one that never came and drew the live prints alone, one
        // candle, which is what a range chart opened beside its twin showed.
        //
        // The same object, not a copy: a range bar is written at its sequence
        // number, so the same frame folded into it from either pane writes the
        // same values in the same place.
        const twin = panesRef.current.find((q) => q.id !== p.id && prev[q.id]?.key === key)
        if (twin) return { ...prev, [p.id]: prev[twin.id] }
        const s = fromRangeBars([], p.symbol)
        s.key = key
        return { ...prev, [p.id]: s }
      })
      continue
    }

    // PAGE_BARS rather than a round number: the server clamps it to what the
    // venue serves in one request, so this asks for as much as one round trip
    // can carry without the browser knowing which venue it is talking to.
    candles(p.tf, PAGE_BARS, p.symbol, venueRef.current)
      .then((r) => {
        loadingRef.current.delete(tag)
        loadedRef.current.set(p.id, key)
        const s = fromHistory(r.bars, r.step_ms, r.symbol)
        s.key = key
        pagingRef.current.set(p.id, { key, pages: 1, done: r.bars.length < 2, busy: false })
        setSeriesByPane((prev) => ({ ...prev, [p.id]: s }))
        // One page ahead, in the background. Panning back is then instant for
        // the first screen of it, while the chart still appeared as soon as
        // the first page landed rather than waiting for two.
        //
        // Handed the series it is paging from. The store already holds it, but
        // this said so before it did: read from a copy that waited for a
        // render, a refetch asked for the page before the old first bar.
        loadOlder(p.id, s)
      })
      .catch(() => { loadingRef.current.delete(tag) })
  }
  // Deliberately these three and no more. loadOlder and paneKey are rebuilt on
  // every render and naming them would re-run this at render rate, which is the
  // failure the comment above describes; venueRef is a ref and cannot change
  // identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [subsKey, panes, repairTick])

/**
 * One more page of history on the front of a pane's series.
 *
 * Called once after the first page lands, and again whenever the chart is
 * panned near its left edge. Everything about it is bounded: one request per
 * pane at a time, a cap on how far back it will go, and it stops for good on
 * the first page that brings back nothing new, which is how a venue says
 * "there is no more" without saying anything.
 *
 * The splice is series.prepend, and every reason it may refuse a page is
 * written down there. What matters here is that a refusal is not retried: a
 * page that would not splice will not splice on the second ask either, and
 * asking again from a pan handler is a request loop.
 */
const loadOlder = useCallback((paneId, from) => {
  const s = from || seriesNow()[paneId]
  if (!s || !s.n || !s.t0) return

  const pane = panesRef.current.find((p) => p.id === paneId)
  if (!pane) return
  const key = `${venueRef.current || DEFAULT_VENUE}|${pane.symbol}|${pane.tf}`

  let st = pagingRef.current.get(paneId)
  // A pane that has moved to another market starts its paging over.
  if (!st || st.key !== key) {
    st = { key, pages: 1, done: false, busy: false }
    pagingRef.current.set(paneId, st)
  }
  if (st.busy || st.done || st.pages >= MAX_PAGES) return
  if (s.key !== key) return

  st.busy = true
  const end = s.t0
  candles(pane.tf, PAGE_BARS, pane.symbol, venueRef.current, end)
    .then((r) => {
      st.busy = false
      st.pages += 1
      // The pane may have moved while this was in flight. What it is drawing
      // now is the authority, not the request that started this.
      const cur = seriesNow()[paneId]
      if (!cur || cur.key !== key) return
      // Nor a page asked for against a series that has since been fetched
      // again, after a reconnect or a hole. It ends where the old series
      // began, prepend would take it anyway, and the bars between it and the
      // new first bar were filled flat: days of them, found on a live
      // chart. The page for this series is asked for separately.
      if (cur.t0 !== end) return
      if (r.symbol !== cur.symbol || r.step_ms !== cur.step) return

      const grown = prepend(cur, r.bars, r.step_ms, r.symbol)
      if (grown === cur || grown.n === cur.n) {
        // Nothing usable came back: either the venue has no more history or
        // the page was refused. Both mean stop.
        st.done = true
        return
      }
      grown.key = key
      if (r.bars.length < 2) st.done = true
      setSeriesByPane((prev) => (prev[paneId] === cur ? { ...prev, [paneId]: grown } : prev))
    })
    .catch(() => {
      st.busy = false
    })
  // Everything this reads is a ref, which is the whole point of it: the pager
  // must not be rebuilt when a candle arrives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [])

// Refetch the history of a chart whose live series can no longer be trusted.
//
// The series on screen is history fetched once plus every candle that has
// arrived since, and that accumulation is only as complete as the two sockets
// feeding it. Either can lose frames:
//
//   - The venue socket drops and redials. Whatever traded while it was away
//     is never redelivered, and the feed repairs only the candle behind the
//     one forming, so an outage longer than a bar leaves candles nothing
//     ever revisits. `status.gap` is the server saying exactly this.
//   - Our own socket drops. The venue side stayed up and the feed carried on
//     folding, but the closed candles it published while we were away went
//     nowhere, so the reconnect resumes mid-series with a hole behind it.
//
// Either way the bars are missing rather than wrong, and `applyBar` fills the
// indices it skipped flat at the last close, which is the run of doji the
// chart draws where the market actually moved. REST has the real candles the
// whole time, so ask again. This is the refresh that used to be the only fix,
// done for the user and without losing the layout.
const gapSeenRef = useRef(new Set())
const wasOnlineRef = useRef(false)

// The third way, and the one neither of those sees: frames lost with both
// sockets up. The daemon drops what a tab that is behind cannot take, which is
// a background tab coming back after a while, and nothing reports it. Found
// on a live chart as a long flat run of doji with VWAP level across it.
// The hole is the evidence, so the socket handler calls this when a candle
// lands bars past the newest one.
const holeAtRef = useRef(new Map())
holeRef.current = (id) => {
  const now = Date.now()
  if (now - (holeAtRef.current.get(id) || 0) < HOLE_RETRY_MS) return
  holeAtRef.current.set(id, now)
  if (!loadedRef.current.delete(id)) return
  setRepairTick((n) => n + 1)
}

// Whether our socket is up, for the check below when a status frame calls it
// rather than a render.
const onlineRef = useRef(online)
onlineRef.current = online

// The check itself, run when the socket comes or goes, when the panes change,
// and when any venue's status does. The status is the store's, not this
// hook's state, so a status frame does not re-render App to get here: the
// store calls it, once per frame however many arrived. Rebuilt every render
// and read through a ref, so whichever way it is called it sees the current
// panes and the current answer to whether the socket is up.
const repairRef = useRef(null)
repairRef.current = () => {
  let stale = false
  // Only panes that have finished loading. A pane still fetching its first
  // history is already getting the current one and has nothing to repair, and
  // every feed starts life reporting a gap, it has received nothing yet, so
  // it claims a hole rather than a continuity it has not earned. Without this
  // that opening gap closes a second later and every chart on screen fetches
  // its thousand bars twice.
  const forget = (match) => {
    for (const p of panesRef.current) {
      if (!loadedRef.current.has(p.id)) continue
      if (match && !match(p)) continue
      loadedRef.current.delete(p.id)
      stale = true
    }
  }

  // Our socket came back. Nothing about which markets were affected is
  // knowable from here, so every pane is suspect.
  const on = onlineRef.current
  if (on && !wasOnlineRef.current) forget(null)
  wasOnlineRef.current = on

  // A venue socket that reported a hole and has since been repaired from
  // REST. Refetching on the way in rather than on the way out would race the
  // repair and fetch the same hole again.
  for (const [key, st] of Object.entries(store.get('status'))) {
    if (st?.gap) { gapSeenRef.current.add(key); continue }
    if (gapSeenRef.current.delete(key)) {
      forget((p) => mkey(venueRef.current, p.symbol) === key)
    }
  }

  if (stale) setRepairTick((n) => n + 1)
}

useEffect(() => { repairRef.current() }, [online, panes])
useEffect(() => store.subscribe('status', () => repairRef.current()), [store])

// Drop state for panes that no longer exist, so closing a chart does not
// leave its series pinned in memory for the life of the page.
useEffect(() => {
  const live = new Set(panes.map((p) => p.id))
  for (const id of [...loadedRef.current.keys()]) {
    if (!live.has(id)) loadedRef.current.delete(id)
  }
  setSeriesByPane((prev) => {
    const next = {}
    let dropped = false
    for (const [id, s] of Object.entries(prev)) {
      if (live.has(id)) next[id] = s
      else dropped = true
    }
    return dropped ? next : prev
  })
}, [panes, account.venue, setSeriesByPane])

  // The store rather than what is in it. Reading a slice here would make App,
  // which calls this, re-render on every frame of it, which is what the store
  // is for not doing. The widgets subscribe to it; see live.jsx.
  return {
    store, setSeriesByPane, instBySym, instListVenue,
    online, silentMs, send, watched, loadOlder, panesRef, paneKey,
  }
}

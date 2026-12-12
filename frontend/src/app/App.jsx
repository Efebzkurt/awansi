import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { layoutById } from '../features/chart/LayoutPicker.jsx'
import { useSessionLevels } from '../features/market/priorday.js'
import { useColumnWidth } from '../shared/lib/colwidth.js'
import { groupsFor } from '../features/market/depth.js'
import { useSeries } from '../features/market/useSeries.js'
import { MarketContext } from '../features/market/store.js'
import { activeMarket } from '../features/market/active.js'
import {
  LiveBlotter, LiveFundingStats, LiveOrderBook, LiveTradesTape,
} from '../features/market/live.jsx'
import { useStored } from '../shared/lib/useStored.js'
import { useTicket } from '../features/ticket/useTicket.js'
import { collateralFor } from '../shared/lib/money.js'
import { dexOf, quoteOf, rowOnVenue, symbolOnVenue } from '../shared/lib/symbol.js'
import { usePanePrefs } from '../features/chart/lib/usePanePrefs.js'
import { useDrawings, MAX_DRAWINGS } from '../features/chart/lib/useDrawings.js'
import { useToolKeys } from '../features/ticket/hotkeys.js'
import { useEscape } from '../shared/lib/dismiss.js'
import { useWorkspace } from './workspace.js'
import { Tip, useTips } from '../shared/ui/Tip.jsx'
import { useFullscreen } from './hooks/useFullscreen.js'
import { useLeverage } from './hooks/useLeverage.js'
import LiveHeader from './LiveHeader.jsx'
import { useWatchlist, watchOwner } from './hooks/useWatchlist.js'
import { mergeIndicators, readHiddenLevels } from '../features/chart/lib/paneprefs.js'
import TerminalHeader from './TerminalHeader.jsx'
import ChartWidget from '../features/chart/ChartWidget.jsx'
import { MAX_CUSTOMS } from '../features/chart/ChartTheme.jsx'
import { readShelf } from '../features/chart/lib/theme.js'
import TicketWidget from '../features/ticket/TicketWidget.jsx'
import Wallets from '../features/wallets/Wallets.jsx'
import { readWallets } from '../features/wallets/wallets.js'
import { MAX_LINES, MIN_LINES, SIDES, SIZE_UNITS } from '../features/market/tape.js'
import {
  DEFAULT_DOCK, WIDGETS, colFloor, colIndex, dockFromLegacy, dockIds, gripEdge, idsOf, normalizeDock,
  removeWidget, setSizes, sizesOf, withTicketFrom, withoutTicket,
} from './dock/dock.js'
import { useDock } from './dock/useDock.js'
import { useDockPlacement } from './dock/useDockPlacement.js'
import DockPlacer, { DockGhost } from './dock/DockPlacer.jsx'
import DockColumn from './dock/DockColumn.jsx'
import { useDockRoom } from './dock/useDockRoom.js'
import { useMe } from '../features/auth/auth.js'
import { useAccount } from '../features/account/useAccount.js'
import Exchanges from '../features/exchanges/Exchanges.jsx'
import ChallengeRules, { useChallenge } from '../features/propr/Challenge.jsx'
import AccountPicker, { useProprAccounts } from '../features/propr/AccountPicker.jsx'
import { lossRoom } from '../features/propr/challenge.js'
import { useStopPastLimit } from '../features/propr/useStopPastLimit.js'
import ConfirmDialog from '../shared/ui/ConfirmDialog.jsx'
import Toasts from '../features/account/Toasts.jsx'
import { usePaneLayout, makePane, DEFAULT_SYMBOLS } from './hooks/usePaneLayout.js'
import { useTicketFigures } from './hooks/useTicketFigures.js'
import { DEFAULT_VENUE } from '../shared/lib/venues.js'
import useConnectPrompt from '../features/exchanges/useConnectPrompt.js'
import Profile from '../features/profile/Profile.jsx'
import { go, PAGES } from './router.js'
import PhoneDesk, { PANEL_KEY, readPanel } from '../features/phone/PhoneDesk.jsx'
import PhoneHeader from '../features/phone/PhoneHeader.jsx'
import { PhoneContext } from '../shared/lib/phone.js'
import { previewAs } from '../shared/api/session.js'
import { claimStorage, reloadOnce } from '../shared/lib/owned.js'
import { LINK_FIELDS, LINK_KEYS, chartPairs, measurePanes, readLinked } from '../features/chart/lib/chartPairs.js'

// Which of the two depth views the rail is showing. Remembered, because it is a way of
// reading rather than a thing you do, nobody picks it twice.
//
// v2 because the default moved from the book to the ladder. The key is the whole
// memory of the choice, so leaving it at v1 would have shipped the new default to
// nobody who had ever opened the terminal, they would all still be holding the old
// one, chosen for them rather than by them.
const DEPTH_KEY = 'tb.depth.v2'
const GROUP_KEY = 'tb.group.v1'
const BOOK_SYMBOL_KEY = 'tb.book.symbol.v1'
// The trades widget's and the funding widget's own markets, and the trades
// widget's settings: the smallest and largest print it lists, whether it writes sizes in
// dollars or the coin, and which side's prints it lists.
const TAPE_SYMBOL_KEY = 'tb.trades.symbol.v1'
const FUNDING_SYMBOL_KEY = 'tb.funding.symbol.v1'
// The ticket's market, one of the charts'. See ticketMarket.
const TICKET_SYMBOL_KEY = 'tb.ticket.symbol.v1'
const TAPE_MIN_KEY = 'tb.trades.min.v1'
const TAPE_MAX_KEY = 'tb.trades.max.v1'
const TAPE_UNIT_KEY = 'tb.trades.unit.v1'
const TAPE_SIDE_KEY = 'tb.trades.side.v1'
// The wallets widget's list of followed addresses. See features/wallets.
const WALLETS_KEY = 'tb.wallets.v1'
const readWalletList = (s) => {
  try { return readWallets(JSON.parse(s)) } catch { return [] }
}
const readSymbol = (s) => (s && /^[A-Z0-9:._-]+$/i.test(s) ? s : DEFAULT_SYMBOLS[0])
const readMin = (s) => (s !== null && s !== '' && MIN_LINES.includes(Number(s)) ? Number(s) : 0)
const readMax = (s) => (s !== null && s !== '' && MAX_LINES.includes(Number(s)) ? Number(s) : 0)
const readUnit = (s) => (SIZE_UNITS.includes(s) ? s : 'usd')
const readSide = (s) => (SIDES.includes(s) ? s : 'all')
const CUSTOMS_KEY = 'tb.chart.customs.v1'
// The built-in themes the theme panel offers, by id. See readShelf.
const SHELF_KEY = 'tb.chart.shelf.v1'
// Kept as JSON; anything that is not a list of palettes reads as none.
const readCustoms = (s) => {
  try {
    const v = JSON.parse(s)
    return Array.isArray(v) ? v.filter((p) => p && typeof p === 'object' && p.up && p.bg).slice(0, MAX_CUSTOMS) : []
  } catch { return [] }
}
// Whether the chart widget shows its drawing rail. The ticket is a widget of
// its own and always on screen, see dock.js.
const RAIL_KEY = 'tb.chart.rail.v1'
const onOff = (s) => s !== '0'
const asOnOff = (v) => (v ? '1' : '0')
// Whether the ticket is hidden from the desk. Off unless it was turned on.
const TICKET_HIDDEN_KEY = 'tb.ticket.hidden.v1'
const isOn = (s) => s === '1'


export default function App({ view = 'terminal', phone = false }) {
  const profile = view === 'profile'
  // The desk's keys stay with the desk. Its charts and its ticket listen on the
  // window, and while the profile is up they are mounted behind it: W and S
  // would still send a staged order, Delete would still take a drawing off a
  // chart nobody can see. Stopped at the window on the way in, before any of
  // them hears it. Typing in a field and Escape still go through, the first
  // because the dialogs opened from the profile have fields, the second
  // because Escape is how those dialogs close.
  // The window's scroller, which is this component's root rather than the
  // page: see .app in layout.css. Both views scroll it, so a view arrived at
  // starts at its top, the way a page navigated to does, rather than wherever
  // the other one was left.
  const appRef = useRef(null)
  useLayoutEffect(() => {
    if (appRef.current) appRef.current.scrollTop = 0
  }, [profile])
  useEffect(() => {
    if (!profile) return undefined
    const hold = (e) => {
      if (e.key === 'Escape') return
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.stopPropagation()
    }
    window.addEventListener('keydown', hold, true)
    window.addEventListener('keyup', hold, true)
    return () => {
      window.removeEventListener('keydown', hold, true)
      window.removeEventListener('keyup', hold, true)
    }
  }, [profile])
  // The terminal's account. None is a supported state, not a loading failure:
  // the terminal draws public market data either way, so nothing below waits
  // on this.
  const { me, loading: meLoading } = useMe()


  // The account: balances, positions the exchange reports, orders, fills.
  //
  // Held in a ref as well so the socket handler can reach it without being
  // rebuilt on every balance tick, the same reason panesRef exists below.
  const account = useAccount(me)
  // Propr's challenge, read while Propr is connected, and drawn inside its row
  // in the balance menu. See features/propr.
  // Read again at once when the connections are, which is after the
  // challenge traded is switched.
  const proprOn = account.connectedVenues.includes('propr')
  const challenge = useChallenge(proprOn, account.fills, account.connections)
  // Every challenge on the key, for the picker in place of the challenge's
  // name, where there is more than one. See features/propr/AccountPicker.
  const [proprAccts, setProprAccts] = useProprAccounts(proprOn, account.connections)
  const { chooseAccount, toast: accountToast } = account
  const chooseProprAccount = useCallback(async (id, label) => {
    try {
      const r = await chooseAccount('propr', id, label)
      if (r?.accounts) setProprAccts(r.accounts)
    } catch (err) {
      accountToast({ kind: 'error', title: 'Account Not Changed', detail: String(err.message || err) })
    }
  }, [chooseAccount, accountToast, setProprAccts])
  const balanceDetails = useMemo(
    () => (challenge
      ? {
        propr: (
          <ChallengeRules
            as="div"
            figures={challenge}
            name={proprAccts?.length > 1
              ? <AccountPicker accounts={proprAccts} onChoose={chooseProprAccount} className="chal-pick" />
              : null}
          />
        ),
      }
      : undefined),
    [challenge, proprAccts, chooseProprAccount],
  )
  // What a trade may lose before the challenge fails, for the chart to draw
  // where that happens. Only while Propr is the account the chart trades.
  const proprRoom = useMemo(
    () => (account.venue === 'propr' ? lossRoom(challenge) : null),
    [account.venue, challenge],
  )
  const accountRef = useRef(account)
  accountRef.current = account

  // The venue every pane is charting. Held in a ref as well because the subs
  // effect and the history fetch both read it, and neither should re-run
  // merely because a balance ticked.
  const venueRef = useRef(account.venue)

  // What the daemon says it is. Empty until the socket has said hello, and
  // "-dev" on a build from a changed checkout, see version in cmd/awansid.
  //
  // Up here rather than beside what draws it, because useSeries is handed the
  // setter and a hook's arguments are evaluated while the component renders: a
  // const declared below the call is a temporal dead zone, not a late read.
  const [build, setBuild] = useState('')

  venueRef.current = account.venue || DEFAULT_VENUE

  // The order the pointer is over in the blotter, so the chart can promote its
  // mark to a full line while it is being read. The two panels list the same
  // orders and this is what ties a row to the price it is waiting at.
  const [hoveredOrder, setHoveredOrder] = useState('')

  // The position being worked on alone.
  //
  // Pressing a row in the blotter puts that market on the chart with nothing
  // else drawn on it: no other orders resting, no other brackets. The reason is
  // the levels, a target and a stop are dragged on the chart, and a chart with
  // four other lines on it is one where the line under the pointer is a guess.
  //
  // It is a view and not a mode: nothing about the account changes, the row
  // stays where it is, and the next press somewhere else puts the rest of the
  // orders back. Kept as the market rather than the position object, because
  // the object is replaced by every frame of the private stream.
  const [lonePosition, setLonePosition] = useState(null)


  const [showExchanges, setShowExchanges] = useState(false)
  const [connectVenue, setConnectVenue] = useState('')
  // Every "connect" in the terminal opens through here: the ticket's, the
  // account menu's, the notice on a refused order. Passed down in place of
  // setShowExchanges, and as stable as that setter, since the ticket's send
  // leaves it out of its dependencies.
  const openExchanges = useCallback((show = true) => setShowExchanges(Boolean(show)), [])
  // With no exchange working, the exchanges dialog opens on its own, once a
  // visit. Not over the dev server's previews, whose accounts are made up.
  useConnectPrompt({
    authed: me.authed && !previewAs(),
    known: account.connectionsKnown,
    connected: account.connectedVenues,
    onPrompt: () => { setConnectVenue(account.venue); openExchanges() },
  })
  // The order size, in USDT. Named for its unit: this held base units until the
  // ticket started asking in dollars, and a variable called qty holding a
  // notional is precisely how a wrong-units bug gets written.
  const [sizeUsd, setSizeUsd] = useState('')

  const [layoutId, setLayoutId] = useState('single')
  const [panes, setPanes] = useState(() => [makePane(DEFAULT_SYMBOLS[0])])
  // The charts a shrinking layout took away, newest first.
  //
  // Three BTCUSDT charts cut to two and back to three used to come back with
  // ETHUSDT in the third slot: the pane was thrown away and the layout built a
  // fresh one out of the first symbol not already on screen. Per-pane settings
  // are keyed by slot, so a chart put back in the slot it left finds its own
  // indicators and colours waiting.
  //
  // A ref, because nothing renders from it and it is not part of the workspace:
  // a reload starts from the panes that were on screen when it was saved, not
  // from what some layout change earlier that day had put aside. Panes closed
  // by hand are not shelved, see closePane, which is somebody saying they do
  // not want that chart rather than that they want less of the window.
  const shelvedPanes = useRef([])
  const [activeId, setActiveId] = useState(null)


  // Who the arrangement on screen belongs to: an account, a guest, or nobody
  // yet. The last answer is held through a server that cannot be reached, so
  // a blink does not hand the screen to a guest and back.
  const ownerRef = useRef('')
  const ownerNow = watchOwner(me, meLoading)
  if (ownerNow) ownerRef.current = ownerNow
  const owner = ownerRef.current

  // The arrangement in this browser follows whoever is here. A change of
  // owner under a page that has already read the old one's, a different
  // account, or a session that ran out, loads the page again on the right
  // one. Not on the dev server's previews, which share the browser with the
  // real account in the next tab. See shared/lib/owned.js.
  const pageOwner = useRef('')
  useEffect(() => {
    if (!owner || previewAs()) return
    const moved = claimStorage(owner)
    const seen = pageOwner.current
    pageOwner.current = owner
    if (moved || (seen && seen !== owner)) reloadOnce()
  }, [owner])

  // The watchlist, the signed-in account's own or the guest's. See
  // useWatchlist.
  const { watch, setWatch } = useWatchlist(owner)

  // The row of widgets, left to right, and carrying one to a new place in it.
  // See dock/dock.js.
  const [dock, setDock] = useDock()
  const dockRef = useRef(null)

  // One widget on the whole screen. See useFullscreen.
  const { full, frameRef, toggleWidget } = useFullscreen()

  // The ticket hidden from the desk, by the eye on its tab, for somebody who
  // aims every order on the chart and sizes it on the line alone: the header
  // draws that line while the ticket is away, see HeaderSize. Hidden, not
  // taken off: the dock that is kept still holds it, where it stood. And
  // never on the chart's full screen, which has no header and takes the
  // ticket with it so an order can still be sized there.
  const [ticketHidden, setTicketHidden] = useStored(TICKET_HIDDEN_KEY, isOn, asOnOff)
  const ticketOff = ticketHidden && full !== 'chart' && !phone
  // The row as arranged on screen. With the ticket hidden a drag is measured
  // on a row without it, so what it changes is put back into the kept dock
  // with the ticket beside the neighbour it had. See withTicketFrom.
  const deskDock = ticketOff ? withoutTicket(dock) : dock
  const setDeskDock = useCallback((f) => {
    if (!ticketOff) return setDock(f)
    return setDock((d) => withTicketFrom(typeof f === 'function' ? f(withoutTicket(d)) : f, d))
  }, [ticketOff, setDock])
  // Signed out, the desk is the default one and cannot be rearranged, the way
  // a position cannot be opened: what is kept is the account's. While the
  // account is still being read the saved row stands, so a signed-in reader
  // does not watch their desk swap out and back on every load.
  const canArrange = me.authed
  const shownDock = me.authed || meLoading ? deskDock : (ticketOff ? withoutTicket(DEFAULT_DOCK) : DEFAULT_DOCK)
  const arrangeLocked = useCallback(() => account.gate({ to: 'arrange your desk' }), [account])
  // What happens when a widget is put on the desk, filled in below where the
  // widgets' pairs are declared. See widgetAdded.
  const widgetAddedRef = useRef(null)
  const placement = useDockPlacement({ dockRef, dock: deskDock, setDock: setDeskDock, locked: !canArrange, onLocked: arrangeLocked,
    onAdded: (id) => widgetAddedRef.current?.(id) })
  // Whether the row has run out of room, and whether a new widget would fit.
  // See dock/useDockRoom.js.
  const { over: dockOver, roomFor } = useDockRoom(dockRef, shownDock)
  // A widget picked in the hub, carried to its place: with no room for a
  // column of its own, the only place is in a column already there.
  const addWidget = (id, e) => placement.startAdd(id, e, { stackOnly: !roomFor(id) })
  // The header's icon buttons say what they are the same way the drawing rail's
  // do, rather than falling back to the browser's tooltip for the one control
  // that is not a word.
  const [tip, tipFor] = useTips()


  // The drawing rail. The tool and the switches are one mode for the whole
  // window; the drawings themselves are keyed by symbol, the same way positions
  // are, because a line you drew on BTCUSDT means nothing on ETHUSDT.
  const {
    tool, setTool, magnet, setMagnet, showDrawings, setShowDrawings,
    drawScope, setDrawScope, toolStyle,
    drawingsOn, addDrawing, updateDrawing, removeDrawing, clearDrawings, onToolDone,
    copyDrawing, copiedFor, restyleAll, othersLike, closeSlot: closeDrawingSlot,
    swapSlots: swapDrawingSlots,
  } = useDrawings({
    onFull: () => account.toast({
      kind: 'error',
      title: 'Drawing Limit Reached',
      detail: `A market keeps up to ${MAX_DRAWINGS} drawings. Remove some to draw more.`,
    }),
  })
  // The symbol whose drawings the rail's clear is asking about, while it asks.
  const [wiping, setWiping] = useState(null)
  const askClearDrawings = () => {
    const n = drawingsOn(activeSymbol).length
    // One line is a mis-click to undo; a dozen is an afternoon's work, and the
    // button is one row below the one that hides them.
    if (n > 1) setWiping({ symbol: activeSymbol, n })
    else clearDrawings(activeSymbol)
  }

  // Which market the book reads. Its own, picked in the book's tab, rather
  // than whichever chart was pressed last: a ladder that changed market
  // because a chart was clicked could not be left on the coin being watched.
  const [bookSymbol, setBookSymbol] = useStored(BOOK_SYMBOL_KEY, readSymbol)
  // The same for the trades and the funding widgets, each its own pair.
  const [tapeSymbol, setTapeSymbol] = useStored(TAPE_SYMBOL_KEY, readSymbol)
  const [fundingSymbol, setFundingSymbol] = useStored(FUNDING_SYMBOL_KEY, readSymbol)
  // And the ticket's, picked on the ticket rather than taken from the chart
  // pressed last, but only ever one of the charts' pairs: an entry is aimed
  // on a chart, and a ticket on a market no chart shows would size and send
  // against a price nobody is looking at. See ticketMarket below.
  const [ticketPick, setTicketPick] = useStored(TICKET_SYMBOL_KEY, readSymbol)
  // Each of the three linked to the charts or not: linked, its market is one
  // of the charts' and it follows them. Linked unless turned off. See chartPairs.
  const [bookLinked, setBookLinked] = useStored(LINK_KEYS.book, readLinked, asOnOff)
  const [tapeLinked, setTapeLinked] = useStored(LINK_KEYS.trades, readLinked, asOnOff)
  const [fundingLinked, setFundingLinked] = useStored(LINK_KEYS.funding, readLinked, asOnOff)
  // The wallets the wallets widget follows, kept whether or not the widget is
  // on the desk, and with the account like the watchlist.
  const [wallets, setWallets] = useStored(WALLETS_KEY, readWalletList, JSON.stringify)

  // A widget just put on the desk reads the biggest chart's market rather
  // than whichever pair it last read: a gold tape beside a HYPE chart and a
  // BTC chart is not what anybody adding a tape wanted.
  widgetAddedRef.current = (id) => {
    const sym = chartPairs(panes, measurePanes())[0]
    if (!sym) return
    if (id === 'book') setBookSymbol(sym)
    if (id === 'trades') setTapeSymbol(sym)
    if (id === 'funding') setFundingSymbol(sym)
  }
  const [tapeMin, setTapeMin] = useStored(TAPE_MIN_KEY, readMin)
  const [tapeMax, setTapeMax] = useStored(TAPE_MAX_KEY, readMax)
  const [tapeUnit, setTapeUnit] = useStored(TAPE_UNIT_KEY, readUnit)
  const [tapeSide, setTapeSide] = useStored(TAPE_SIDE_KEY, readSide)
  // Which of the prints and funding the phone's Market tab shows, and whether
  // that tab is the one on screen.
  const [phonePanel, setPhonePanel] = useStored(PANEL_KEY, readPanel)
  const [phoneMarketOn, setPhoneMarketOn] = useState(false)

  // The chart widget's drawing rail, put away from the chart's tab.
  const [showRail, setShowRail] = useStored(RAIL_KEY, onOff, asOnOff)

  const [depth, setDepth] = useStored(DEPTH_KEY, (s) => (s === 'book' ? 'book' : 'dom'))

  // How coarsely the depth is grouped, held as a step off the tick rather than as a
  // price. A price would be meaningless on the next symbol, 10 is four bands out on
  // BTCUSDT and off the end of the book on a coin trading at sixty cents, whereas
  // "ten times the tick" is the same idea in every market.
  const [groupIdx, setGroupIdx] = useStored(GROUP_KEY, (s) => {
    const n = Number(s)
    return Number.isInteger(n) && n >= 0 ? n : 0
  })




  const layout = layoutById(layoutId)
  const active = panes.find((p) => p.id === activeId) || panes[0]

  // The market the depth is drawn for. The desk's book is a widget with its
  // own pair; the phone's sits beside the ticket and reads the chart above it,
  // which is the only chart the phone shows.
  const depthSymbol = phone ? active?.symbol : bookSymbol

  // Which chart the rail is pointed at, as a slot.
  const activeSlot = panes.findIndex((p) => p.id === active?.id)

  // What that chart is set to draw, and what the window is set to look like.
  //
  // Up here rather than beside what reads it, because the workspace document
  // below is a useMemo and a useMemo body runs while the component renders,
  // so what it names has to exist by then. See features/chart/lib/usePanePrefs.js.
  const {
    indByPane, setIndByPane, indicatorsFor, setPaneIndicators, turnIndicatorOff, patchIndicator,
    colours, setColours, coloursByPane, setColoursByPane,
    coloursFor, changeColoursAt, closeSlot: closePrefsSlot, swapSlots: swapPrefsSlots,
    hiddenByPane, setHiddenByPane, hiddenLevelsFor, setPaneHiddenLevels,
  } = usePanePrefs(activeSlot)
  // The charts the theme panel is setting while it is open, outlined on the
  // grid so the reader can see which. See ChartTheme.
  const [themeSlots, setThemeSlots] = useState(null)
  // The theme panel's draft, by slot, which the charts draw until it is applied
  // or thrown away. See ChartTheme.
  const [themePreview, setThemePreview] = useState(null)
  // The reader's own chart themes, up to MAX_CUSTOMS. See ChartTheme.
  const [customThemes, setCustomThemes] = useStored(CUSTOMS_KEY, readCustoms, JSON.stringify)
  // The built-in themes the panel offers as tiles. See ChartTheme.
  const [themeShelf, setThemeShelf] = useStored(SHELF_KEY, readShelf, JSON.stringify)
  const drawnColoursFor = useCallback(
    (slot) => themePreview?.[slot] || coloursFor(slot),
    [themePreview, coloursFor],
  )

  // Everything the market pushes, and the history behind it: the socket, the
  // quotes, the books, the funding, the per-pane series and the pager. See
  // features/market/useSeries.js, and its note on why the socket and the pager cannot be
  // two hooks.
  //
  // What the market pushes is in `store`, and this component never reads it
  // while it renders: a slice read here would re-render the whole desk on
  // every frame of it, which is what the store is there to stop. The widgets
  // that draw it subscribe to it, see features/market/live.jsx, and a click
  // that needs the live price reads it at the click, see `live` below.
  //
  // The trades and funding widgets' markets only while they are on the desk:
  // an empty one lets go of what the daemon holds for it.
  const deskHas = (id) => !phone && dockIds(shownDock).includes(id)
  // The phone's prints and funding are the charted market's, and only while
  // the Market tab is open on their panel.
  const phoneHas = (id) => (phone && phoneMarketOn && phonePanel === id ? active?.symbol || '' : '')
  const {
    store, instBySym, instListVenue,
    online, silentMs, send, loadOlder,
  } = useSeries({
    account, accountRef, panes, bookSymbol: depthSymbol, watch, venueRef, setBuild,
    tapeSymbol: phone ? phoneHas('trades') : (deskHas('trades') ? tapeSymbol : ''),
    fundingSymbol: phone ? phoneHas('funding') : (deskHas('funding') ? fundingSymbol : ''),
  })

  // Connecting a key happens over HTTP; the streams it should open belong to
  // that socket. No dependency array on purpose, send is rebuilt every render
  // and all this does is keep a ref pointing at the current one.
  useEffect(() => { account.bindSocket(send) })


  // Saved markets on this exchange's own contracts.
  //
  // A pane names a symbol, and a screen saved before the terminal traded on
  // Hyperliquid alone can name BTCUSDT, which Hyperliquid does not list. So
  // whenever the market list arrives, a pane on a market it does not carry
  // moves to the one with the same base asset. A pane with no such market is
  // left as it is, and says so on its own. See symbolOnVenue.
  const venueNow = account.venue || ''
  // Run again whenever the panes name other markets, which is also how a
  // screen restored from the account is put onto this exchange's contracts.
  const paneSymbols = panes.map((p) => p.symbol).join(',')

  // A widget linked to the charts reads one of their markets. One a chart has
  // just left, or one linked while it read something else, moves to the
  // biggest chart's.
  useEffect(() => {
    const ps = chartPairs(panes, measurePanes())
    if (!ps.length) return
    if (bookLinked && !ps.includes(bookSymbol)) setBookSymbol(ps[0])
    if (tapeLinked && !ps.includes(tapeSymbol)) setTapeSymbol(ps[0])
    if (fundingLinked && !ps.includes(fundingSymbol)) setFundingSymbol(ps[0])
    // The ticket is always linked.
    if (!ps.includes(ticketPick)) setTicketPick(ps[0])
    // paneSymbols stands for panes: a pane object changes on every candle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneSymbols, bookLinked, tapeLinked, fundingLinked, bookSymbol, tapeSymbol, fundingSymbol,
      ticketPick, setBookSymbol, setTapeSymbol, setFundingSymbol, setTicketPick])
  useEffect(() => {
    if (!instBySym || Object.keys(instBySym).length === 0) return
    if (instListVenue !== venueNow) return
    setPanes((prev) => {
      let changed = false
      const next = prev.map((p) => {
        const to = symbolOnVenue(p.symbol, instBySym) || p.symbol
        if (to === p.symbol) return p
        changed = true
        return { ...p, symbol: to }
      })
      return changed ? next : prev
    })
    // The widgets' markets move with them, for the same reason.
    setBookSymbol((cur) => symbolOnVenue(cur, instBySym) || cur)
    setTapeSymbol((cur) => symbolOnVenue(cur, instBySym) || cur)
    setFundingSymbol((cur) => symbolOnVenue(cur, instBySym) || cur)
    setTicketPick((cur) => symbolOnVenue(cur, instBySym) || cur)
  }, [instBySym, instListVenue, venueNow, paneSymbols, setBookSymbol, setTapeSymbol, setFundingSymbol,
      setTicketPick])

  // The watchlist as it reads on this exchange: each saved row on this
  // exchange's own contract for the same coin.
  const watchShown = useMemo(
    () => (watch || []).map((r) => rowOnVenue(r, instBySym)),
    [watch, instBySym],
  )
  // An edit saves the rows as they were saved, not as shown: a row shown as
  // BTCUSDC may still be BTCUSDT on file, and an edit to a different row must
  // not rewrite it.
  const saveWatch = useCallback((rows) => {
    const saved = new Map()
    ;(watch || []).forEach((r, i) => {
      const shown = watchShown[i]?.symbol
      if (shown && !saved.has(shown)) saved.set(shown, r.symbol)
    })
    setWatch(rows.map((r) => (saved.has(r.symbol) ? { ...r, symbol: saved.get(r.symbol) } : r)))
  }, [watch, watchShown, setWatch])

  // How many charts, on which markets. See hooks/usePaneLayout.js.
  const { setLayout, updatePane, closePane, swapPanes } = usePaneLayout({
    panes, setPanes, setLayoutId, setActiveId, shelvedPanes,
    instBySym, market: store, account,
    // Each chart's colours, indicators and own drawings move up a place with
    // it when a chart before it is closed.
    onClosed: (slot) => { closePrefsSlot(slot); closeDrawingSlot(slot) },
    // And with it when it trades places with another.
    onSwapped: (a, b) => { swapPrefsSlots(a, b); swapDrawingSlots(a, b) },
  })

  // The whole arrangement, as one document, and the way back from one.
  //
  // Everything in it is already kept in localStorage; this is the copy that
  // belongs to the account rather than to this browser, so a signed-in user
  // opens the screen they left on another machine. Nothing here is load-bearing,
  // a failed sync leaves the local copy running the terminal exactly as before.
  const workspace = useMemo(() => ({
    v: 1,
    layout: layoutId,
    panes: panes.map((p) => ({ symbol: p.symbol, tf: p.tf })),
    colours,
    coloursByPane,
    indicators: indByPane,
    hiddenLevels: hiddenByPane,
    watch: watch || [],
    depth,
    groupIdx,
    bookSymbol,
    tapeSymbol,
    fundingSymbol,
    ticketSymbol: ticketPick,
    [LINK_FIELDS.book]: bookLinked,
    [LINK_FIELDS.trades]: tapeLinked,
    [LINK_FIELDS.funding]: fundingLinked,
    tapeMin,
    tapeMax,
    tapeUnit,
    tapeSide,
    showRail,
    hideTicket: ticketHidden,
    customThemes,
    themeShelf,
    dock,
    drawScope,
    wallets,
  }), [layoutId, panes, colours, coloursByPane, indByPane, hiddenByPane, watch, depth, groupIdx,
       bookSymbol, tapeSymbol, fundingSymbol, ticketPick, bookLinked, tapeLinked, fundingLinked,
       tapeMin, tapeMax, tapeUnit, tapeSide,
       showRail, ticketHidden, customThemes, themeShelf, dock, drawScope, wallets])

  // Applied once, on the way in, over a screen nobody has touched yet.
  //
  // Each field is checked before it is used: this document was written by an
  // older build as often as by this one, and a missing key has to mean "keep
  // what is here" rather than "blank it".
  const applyWorkspace = useCallback((doc) => {
    if (!doc || typeof doc !== 'object') return
    if (Array.isArray(doc.panes) && doc.panes.length) {
      setPanes(doc.panes.slice(0, 4).map((p) => makePane(p?.symbol || DEFAULT_SYMBOLS[0], p?.tf || '5m')))
    }
    if (typeof doc.layout === 'string') setLayoutId(doc.layout)
    if (doc.colours && typeof doc.colours === 'object') setColours(doc.colours)
    if (doc.coloursByPane && typeof doc.coloursByPane === 'object') setColoursByPane(doc.coloursByPane)
    if (doc.indicators && typeof doc.indicators === 'object') {
      const out = {}
      for (const [slot, set] of Object.entries(doc.indicators)) out[slot] = mergeIndicators(set)
      setIndByPane(out)
    }
    if (doc.hiddenLevels && typeof doc.hiddenLevels === 'object') setHiddenByPane(readHiddenLevels(doc.hiddenLevels))
    if (Array.isArray(doc.watch) && doc.watch.length) setWatch(doc.watch)
    if (doc.depth === 'dom' || doc.depth === 'book') setDepth(doc.depth)
    if (Number.isInteger(doc.groupIdx)) setGroupIdx(doc.groupIdx)
    if (typeof doc.bookSymbol === 'string' && doc.bookSymbol) setBookSymbol(doc.bookSymbol)
    if (typeof doc.tapeSymbol === 'string' && doc.tapeSymbol) setTapeSymbol(readSymbol(doc.tapeSymbol))
    if (typeof doc.fundingSymbol === 'string' && doc.fundingSymbol) setFundingSymbol(readSymbol(doc.fundingSymbol))
    if (typeof doc.ticketSymbol === 'string' && doc.ticketSymbol) setTicketPick(readSymbol(doc.ticketSymbol))
    if (typeof doc[LINK_FIELDS.book] === 'boolean') setBookLinked(doc[LINK_FIELDS.book])
    if (typeof doc[LINK_FIELDS.trades] === 'boolean') setTapeLinked(doc[LINK_FIELDS.trades])
    if (typeof doc[LINK_FIELDS.funding] === 'boolean') setFundingLinked(doc[LINK_FIELDS.funding])
    if (MIN_LINES.includes(doc.tapeMin)) setTapeMin(doc.tapeMin)
    if (MAX_LINES.includes(doc.tapeMax)) setTapeMax(doc.tapeMax)
    if (SIZE_UNITS.includes(doc.tapeUnit)) setTapeUnit(doc.tapeUnit)
    if (SIDES.includes(doc.tapeSide)) setTapeSide(doc.tapeSide)
    if (typeof doc.showRail === 'boolean') setShowRail(doc.showRail)
    if (typeof doc.hideTicket === 'boolean') setTicketHidden(doc.hideTicket)
    // An older document's showTicket is let go: the ticket is a widget that
    // cannot be closed now, and a dock without it gets it back, see
    // normalizeDock.
    // An older document's ticketMode is let go too: the ticket has one form,
    // the classic one, and the chart's keys and menu still aim an order.
    if (Array.isArray(doc.customThemes)) setCustomThemes(readCustoms(JSON.stringify(doc.customThemes)))
    if (Array.isArray(doc.themeShelf)) setThemeShelf(readShelf(doc.themeShelf))
    // The row of widgets. A document from before widgets existed says only
    // whether the watchlist's column was open, which is the same screen.
    if (Array.isArray(doc.dock)) setDock(normalizeDock(doc.dock))
    else if (typeof doc.showWatch === 'boolean') setDock(dockFromLegacy(doc.showWatch))
    if (doc.drawScope === 'all' || doc.drawScope === 'own') setDrawScope(doc.drawScope)
    if (Array.isArray(doc.wallets)) setWallets(readWallets(doc.wallets))
    // The three setters this uses are usePanePrefs's own, and that hook is
    // called below this callback, so naming them here is a temporal dead
    // zone rather than a stale closure, which is what a dependency array
    // evaluated during render does with a const from further down. They are
    // useState setters and stable, so there is nothing to name anyway.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Coming back to this window, the account's watchlist and followed wallets
  // as the server has them now: a coin added on the phone is on the desk's
  // list by the time anybody looks, and the desk's next save carries it
  // rather than writing the list it loaded an hour ago over it. Only those
  // two, which are the account's on every machine; the rest of the
  // arrangement stays as this screen has it.
  const refreshWorkspace = useCallback((doc) => {
    if (Array.isArray(doc?.watch) && doc.watch.length) setWatch(doc.watch)
    if (Array.isArray(doc?.wallets)) setWallets(readWallets(doc.wallets))
  }, [setWatch, setWallets])

  useWorkspace(me, workspace, applyWorkspace, refreshWorkspace)

  useToolKeys(setTool, tool)





  const activeSymbol = active?.symbol

  // The charted market as it is right now: the price every entry is aimed at
  // (see priceOf for which price that is), its best bid and ask, its candles,
  // and every market's funding record. Read off the store when it is called,
  // by the ticket's clicks and by the readers the chart calls while it draws,
  // so none of them is rebuilt on every frame and none of them is a frame
  // behind. Stable: what it reads is held in a ref that every render updates.
  const liveRef = useRef(null)
  liveRef.current = { store, venue: account.venue, symbol: activeSymbol, paneId: active?.id }
  const live = useCallback(() => {
    const { store: s, venue, symbol, paneId } = liveRef.current
    return activeMarket(s, venue, symbol, paneId)
  }, [])

  // The ticket's market: its own pick while a chart is on it, and the phone's
  // one chart on the phone. Until the effect above has moved a pick no chart
  // holds, it reads the active chart's rather than a market nobody sees.
  const ticketMarket = !phone && panes.some((p) => p.symbol === ticketPick) ? ticketPick : activeSymbol
  // The chart its price is read off: the active one when that is on it.
  const ticketPaneId = active?.symbol === ticketMarket
    ? active.id
    : panes.find((p) => p.symbol === ticketMarket)?.id
  const ticketRef = useRef(null)
  ticketRef.current = { store, venue: account.venue, symbol: ticketMarket, paneId: ticketPaneId }
  const ticketLive = useCallback(() => {
    const { store: s, venue, symbol, paneId } = ticketRef.current
    return activeMarket(s, venue, symbol, paneId)
  }, [])

  // An order being arranged, before anybody has agreed to send it.
  //
  // The first click of an armed entry no longer trades. It puts one of these on
  // the chart: an entry price, a side, a target and a stop proposed from the
  // market's own volatility, and the size the ticket is set to. Everything on it
  // can then be moved, the levels by dragging, the size by retyping what the
  // stop is worth, and the second click on the same side is what sends it.
  //
  // Why two clicks rather than one: the numbers that decide whether a trade is

  // The venue's session levels for every market on screen, prior day, week
  // and month and today's open. One daily and one weekly request per market,
  // refreshed when the venue's day turns rather than polled, see
  // features/market/priorday.js, which is also where the reason it does not come from the
  // bars already loaded is written down.
  // How wide each column is, dragged and remembered. The floors, ceilings and
  // keys are in dock.js beside the rest of what a widget is. A widget is
  // dragged by the edge facing the chart, which changes side when it is moved
  // past it.
  const [ticketWidth, onTicketGrip] = useColumnWidth({
    ...WIDGETS.ticket.width, edge: gripEdge(shownDock, 'ticket'),
  })
  const [bookWidth, onBookGrip] = useColumnWidth({
    ...WIDGETS.book.width, edge: gripEdge(shownDock, 'book'),
  })
  const [tapeWidth, onTapeGrip] = useColumnWidth({
    ...WIDGETS.trades.width, edge: gripEdge(shownDock, 'trades'),
  })
  const [fundingWidth, onFundingGrip] = useColumnWidth({
    ...WIDGETS.funding.width, edge: gripEdge(shownDock, 'funding'),
  })
  const [walletsWidth, onWalletsGrip] = useColumnWidth({
    ...WIDGETS.wallets.width, edge: gripEdge(shownDock, 'wallets'),
  })

  const sessionBySym = useSessionLevels(useMemo(
    () => panes.map((p) => ({ venue: account.venue, symbol: p.symbol })),
    [panes, account.venue],
  ))

  // The ticket's pair's leverage, and writing it back to the exchange, and
  // the active chart's, which an entry armed on it is sent at. See
  // useLeverage.
  const ceilingOf = (s) => account.levLimits?.[s] || instBySym?.[s]?.max_leverage || 0
  const { leverage, setLeverage, saveLeverage, leverageOf } = useLeverage(
    account, ticketMarket, ceilingOf(ticketMarket), activeSymbol,
  )
  const chartLeverage = leverageOf(activeSymbol, ceilingOf(activeSymbol))

  // Arranging an order, sizing it, moving its levels, sending it. See
  // features/ticket/useTicket.js, and its note on why a plan and a draft are not the
  // same thing.
  const {
    staged, focusOrder,
    restingOnChart, stagedOn, positionOn,
    arm, fireArmed, fireNow, flattenSymbol,
    stageAmount, stageRisk,
    resizeToRisk, resizeToAmount, dropLevel, moveEntry,
    commitLevel, clearProtection, cancelEntry, liqEstimate, addLevels, sendAdded, discardAdded,
    sendLevelAt, clearing, confirmClear, cancelClear,
  } = useTicket({
    account, activeSymbol, live, instBySym,
    leverage: chartLeverage, sizeUsd, me,
    setConnectVenue, setShowExchanges: openExchanges, phone,
    ticket: { symbol: ticketMarket, live: ticketLive, leverage },
  })

  // A stop on a Propr challenge the account would never reach: a pop-up, for
  // whatever the charts draw, a plan, a resting entry or a position.
  const chartedTrades = useMemo(() => {
    if (!proprRoom) return []
    const syms = [...new Set(panes.map((p) => p.symbol))]
    return syms.flatMap((s) => {
      const p = stagedOn(account.venue, s) || positionOn(account.venue, s)
      return p ? [{ symbol: s, side: p.side, entry: p.entry, sl: p.sl, qty: p.qty }] : []
    })
  }, [proprRoom, panes, stagedOn, positionOn, account.venue])
  const priceDpOf = useCallback((s) => instBySym[s]?.price_dp ?? 2, [instBySym])
  useStopPastLimit(proprRoom, chartedTrades, account.toast, priceDpOf)

  // An armed entry belongs to the chart under the pointer.
  //
  // It went to the chart pressed last, and nothing on screen says which that
  // is any more: with the pointer on the right chart, L drew its line on the
  // left one. So arming points the ticket at the chart the pointer is over,
  // and while armed, moving onto another chart takes the arm with it. With
  // the pointer off every chart it stays where it was.
  const hoverPane = useRef(null)
  const armedRef = useRef(false)
  armedRef.current = !!arm
  const onHoverPane = useCallback((id) => {
    hoverPane.current = id
    if (id && armedRef.current) setActiveId(id)
  }, [])
  useEffect(() => {
    if (arm && hoverPane.current) setActiveId(hoverPane.current)
  }, [arm])


  // What the ticket and the header read off the account for the charted market.
  // See hooks/useTicketFigures.js.
  const {
    activeInstrument, canTrade, sizingBalance, activeMarginMode,
  } = useTicketFigures({ me, account, instBySym, activeSymbol: ticketMarket })


  // Pressing a position: chart it, and draw nothing else on it.
  const focusPosition = useCallback((p) => {
    if (!p) return
    setLonePosition((cur) => (
      cur && cur.venue === p.venue && cur.symbol === p.symbol
        // A second press on the same row is the way out of it, which is the
        // gesture people try before they look for one.
        ? null
        : { venue: p.venue, symbol: p.symbol }
    ))
    account.setVenue(p.venue)
    if (active) updatePane(active.id, { symbol: p.symbol })
  }, [account, active, updatePane])

  // And pressing anywhere that is not the blotter or a chart puts the rest of
  // the orders back. The chart is excluded because dragging a level on it is
  // the whole point of being in here, and the panel because its own controls
  // are how you close, protect and share the position you are looking at.
  useEffect(() => {
    if (!lonePosition) return undefined
    const onDown = (e) => {
      if (e.target.closest?.('.orders-panel, .grid')) return
      setLonePosition(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [lonePosition])

  // Escape does the same, and is the one gesture that works with the pointer
  // somewhere the press above deliberately ignores.
  useEscape(() => setLonePosition(null), !!lonePosition)


  // Cancel everything, close everything, lock the terminal.
  //
  const groups = useMemo(
    () => groupsFor(instBySym[depthSymbol]?.tick_size || 0.1),
    [instBySym, depthSymbol],
  )
  const group = groups[Math.min(groupIdx, groups.length - 1)]

  // Tell the server how wide a band to group its depth into. It holds the whole
  // book and we hold a panel; grouping there is the difference between forty bands on
  // the wire and the thousand levels they were made from.
  useEffect(() => {
    if (!online) return
    send({ t: 'depth', step: group.step })
  }, [online, group.step, send])

  // What the four parts of the desk are handed, named once so the desk and the
  // phone draw the same parts from the same state. The phone arranges them
  // differently and overrides the few props that are about arrangement (the
  // layout, the column widths); everything that reads or moves the account is
  // these objects, unchanged.
  //
  // None of them carries the market itself: the candles, quotes, books,
  // funding, status, prints and prices are added by the live widget that
  // draws them, from the store. See features/market/live.jsx.
  const chartProps = {
    layout, layoutId, panes, active,
    setActiveId, updatePane, closePane, swapPanes,
    instBySym,
    sessionBySym, watch, loadOlder,
    indicatorsFor, setPaneIndicators,
    turnIndicatorOff, patchIndicator,
    hiddenLevelsFor, setPaneHiddenLevels,
    lossRoom: proprRoom,
    // What each chart draws in, the theme panel's draft over what is saved.
    coloursFor: drawnColoursFor,
    tool, toolStyle, magnet, showDrawings,
    drawingsOn, addDrawing, updateDrawing,
    removeDrawing, onToolDone, onTool: setTool, copyDrawing, copiedFor,
    restyleAll, othersLike,
    account, me,
    activeSymbol, sizeUsd,
    arm, fireArmed,
    hoveredOrder, lonePosition, themeSlots, onHoverPane,
    positionOn, stagedOn, restingOnChart,
    focusOrder, addLevels, sendAdded,
    discardAdded, sendLevelAt,
    commitLevel, moveEntry, dropLevel,
    cancelEntry,
    clearProtection, flattenSymbol,
    stageAmount, stageRisk,
    resizeToRisk, resizeToAmount,
    // Each chart's own full screen button, only while the widget has the screen.
    fullScreen: full === 'chart',
  }

  // What a widget linked to the charts may read: their markets, biggest chart
  // first. A linked widget whose market a chart has left moves to the biggest
  // chart's, see the effect below.
  const pairs = chartPairs(panes, measurePanes())
  const bookLink = { on: bookLinked, set: setBookLinked, pairs }
  const tapeLink = { on: tapeLinked, set: setTapeLinked, pairs }
  const fundingLink = { on: fundingLinked, set: setFundingLinked, pairs }

  const sideProps = {
    // The ticket's market and the pane its live price is read off, and the
    // estimate it works its liquidation figures out with. See LiveTicket.
    // Picked on the ticket from the charts' pairs.
    account, activeSymbol: ticketMarket, activePaneId: ticketPaneId, liqEstimate,
    setTicketSymbol: setTicketPick, ticketPairs: pairs,
    activeInstrument,
    instBySym, watch: watchShown,
    depthSymbol, setDepthSymbol: setBookSymbol, bookLink,
    depth, setDepth,
    group, groups, groupIdx, setGroupIdx,
    leverage, setLeverage, saveLeverage,
    sizeUsd, setSizeUsd,
    sizingBalance, canTrade,
    fireNow,
    marginMode: activeMarginMode,
    me,
    setConnectVenue, setShowExchanges: openExchanges,
    tipFor,
  }

  const blotterProps = {
    // Which build this is, at the end of the tab row. Two terminals that look
    // identical are the reason it is on screen at all: one is served by a
    // laptop and one by the box.
    build,
    orders: account.orders,
    fills: account.fills,
    assetsFor: (s) => instBySym[s],
    // Every connected exchange, not the charted one. The chart shows one
    // market because it has to; this panel answers "what am I holding,
    // anywhere", and it cannot answer that from a quarter of the book. Each
    // row carries its venue's mark.
    positions: Object.values(account.positions),
    venue: account.venue,
    // The mark on a row is a way to that market, not just a label saying where
    // it is. The panel lists every venue and every symbol at once, so the row
    // somebody is reading is regularly neither the exchange nor the market the
    // charts are pointed at, and getting to it was a trip to the header for the
    // venue and the watchlist for the symbol.
    //
    // Both, in one press: the exchange the position is on, and the ticker it
    // is in, on the pane the ticket is already pointed at.
    onVenue: (v, sym) => {
      account.setVenue(v)
      if (sym && active) updatePane(active.id, { symbol: sym })
    },
    dpFor: (s) => instBySym[s]?.price_dp ?? 1,
    // What each market's perpetual costs to hold, fundingFor, is added by
    // LiveBlotter from the store. Keyed the way the feed sends it, venue and
    // symbol, because the same symbol funds at different rates on different
    // exchanges, which is one of the few things this panel can show that a
    // single-venue terminal cannot.
    //
    // Never gated on canTrade. Withdrawing an order and closing a position are
    // both getting out, and getting out is not something this terminal ever
    // refuses.
    onCancel: (o) => account.cancel(o.id || o.venue_order_id, o.venue, o.symbol),
    // The same gate every other close goes through, so a row here and the
    // chart's own close button cannot behave differently: a resting order is
    // cancelled, a filled one is closed at market. The row's own venue, not the
    // charted one, see flattenSymbol.
    onClosePosition: (p, how, share) => flattenSymbol(p.symbol, p.venue, how, share),
    // Arranging the bracket on an order that has not filled. The same call the
    // chart's drag handles make, reached from the row instead, which is the
    // only way to set levels on an order in a market you are not currently
    // charting.
    onProtect: (o, levels) => account.protectOrder(
      o.venue_order_id || o.coid, o.venue, o.symbol, levels),
    // The same call the chart's own drag handles make, reached from the row,
    // which is the only way to protect a position in a market this tab is not
    // charting.
    onProtectPosition: (p, levels) => account.protect(p.venue, p.symbol, levels),
    // Margin into or out of one isolated position, signed. The row's own venue,
    // like every other call on this panel: the position being adjusted is
    // regularly not the one being charted.
    onAdjustMargin: (p, amount) => account.adjustMargin(p.venue, p.symbol, amount),
    // What is free in that market's margin asset, so the dialog can say what
    // there is to add rather than letting the venue answer it with a refusal.
    // Undefined until a balance sheet has been read, which the dialog draws as
    // nothing rather than as zero.
    freeFor: (v, sym) => collateralFor(account.balances[v], quoteOf(sym), dexOf(sym))?.free,
    // The market's leverage ladder, which is what the projected liquidation
    // price is worked against. Signed, so the browser only holds it for the
    // selected venue: a position on another exchange gets no projection rather
    // than one off the wrong ladder.
    tiersFor: (v, sym) => (v === account.venue ? account.levTiers[sym] : null),
    // A market whose margin may be added to and never taken out while the
    // position is open, which the venue would only refuse.
    strictFor: (v, sym) => (v === account.venue ? !!instBySym?.[sym]?.strict_isolated : false),
    onHoverOrder: setHoveredOrder,
    // Pressing a row charts that market on its own. The panel marks the row it
    // is showing; the chart is where the work happens.
    onFocusPosition: focusPosition,
    focus: lonePosition,
    // An exchange is connected but has not answered yet, so "you have none"
    // would be a claim about an account nobody has read.
    reading: account.connectedVenues.length > 0 && Object.keys(account.streams).length === 0,
  }

  // The board's prices, `tickers`, are added by LiveWatchlist from the store.
  const watchProps = {
    rows: watchShown,
    instruments: instBySym,
    venue: account.venue,
    onChange: saveWatch,
    current: activeSymbol,
    onPick: (s) => updatePane(active.id, { symbol: s }),
    // Reading the list is market data and open to everybody; keeping your own
    // is part of the account, so it is behind the gate the ticket is behind:
    // signed in.
    canEdit: me.authed,
    onLocked: () => account.gate({ to: 'keep your own watchlist' }),
  }

  // The drawing rail's: the tools and the switches about drawings, which need
  // no account. The colours are the theme panel's, below.
  const drawProps = {
    tool, onTool: setTool, magnet, onMagnet: setMagnet,
    visible: showDrawings, onVisible: setShowDrawings,
    scope: drawScope, onScope: setDrawScope,
    count: drawingsOn(activeSymbol).length, onClear: askClearDrawings,
  }

  // The chart theme, on the chart widget's tab: every colour on a chart, the
  // candles and the ground, the indicators and the marks, for the chart picked
  // at its head. Behind the same gate the watchlist is, because it is kept per
  // chart on the account. See ChartTheme.
  const themeProps = {
    count: panes.length, activeSlot, coloursFor, layout,
    indicatorsFor, onIndicatorAt: patchIndicator, onIndicatorsAt: setPaneIndicators,
    customs: customThemes, onCustoms: setCustomThemes,
    shelf: themeShelf, onShelf: setThemeShelf,
    onColoursAt: changeColoursAt, onTarget: setThemeSlots, onPreview: setThemePreview,
    onSaved: () => account.toast({ kind: 'ok', title: 'Chart Theme Saved' }),
    canTheme: me.authed,
    onLocked: () => account.gate({ to: 'set the chart theme' }),
  }

  // What every widget's frame is handed: its tab, full screen, the drag that
  // moves it, the close that takes it off, and the grip on the edge facing the
  // chart.
  //
  // A widget sharing a column with others is drawn the column's width, and
  // the column is what has the width and the grip (see DockColumn): the width
  // of the top widget in it, dragged by that one's grip. Its floor is the
  // widest floor in the column. Picked up by its tab, such a widget comes out
  // of the column and is carried on its own, see detach in dock.js.
  const widthOf = {
    ticket: [ticketWidth, onTicketGrip],
    book: [bookWidth, onBookGrip],
    trades: [tapeWidth, onTapeGrip],
    funding: [fundingWidth, onFundingGrip],
    wallets: [walletsWidth, onWalletsGrip],
  }
  const frameFor = (id) => {
    const w = WIDGETS[id]
    const col = shownDock[colIndex(shownDock, id)] ?? id
    const shared = idsOf(col).length > 1
    const [width, onGrip] = widthOf[id] ?? []
    return {
      id,
      title: w.title,
      brief: w.brief,
      frameRef: frameRef(id),
      full: full === id,
      onFull: () => toggleWidget(id),
      onClose: w.removable
        ? () => (canArrange ? setDock((d) => removeWidget(d, id)) : arrangeLocked())
        : null,
      onGrab: (e) => placement.startMove(id, e, { detach: shared }),
      width: shared ? undefined : width,
      grip: onGrip && !shared ? { edge: gripEdge(shownDock, id), onGrip } : null,
      // The narrowest it is drawn when the row runs short. See CHART_MIN.
      style: shared ? undefined : { minWidth: `${colFloor(col)}px` },
      tipFor,
    }
  }

  // A column of more than one widget, one under another. See DockColumn.
  const renderColumn = (col) => {
    if (typeof col === 'string') return renderWidget(col)
    const ids = idsOf(col)
    const [width, onGrip] = widthOf[ids[0]] ?? []
    return (
      <DockColumn
        key={`col-${ids.join('-')}`}
        lead={ids[0]}
        width={width}
        minWidth={colFloor(col)}
        grip={onGrip ? { edge: gripEdge(shownDock, ids[0]), onGrip } : null}
        sizes={sizesOf(col)}
        onSizes={(sizes) => (canArrange ? setDock((d) => setSizes(d, ids[0], sizes)) : arrangeLocked())}
      >
        {ids.map(renderWidget)}
      </DockColumn>
    )
  }

  const renderWidget = (id) => {
    if (id === 'chart') {
      return (
        <ChartWidget
          key="chart"
          /* Full screen is the row rather than the chart's own box, with
             every widget but the chart and the ticket put away (dock.css):
             the size you go to full screen for is the size you want to draw
             and trade at, and the ticket is half of trading. */
          frame={{ ...frameFor('chart'), onFull: () => toggleWidget('chart', dockRef.current) }}
          drawProps={drawProps}
          themeProps={themeProps}
          /* On the rail rather than up in the header. It belongs beside the
             charts it arranges, the header is about the account. */
          layoutProps={{ value: layoutId, onChange: setLayout }}
          panels={{ rail: showRail, setRail: setShowRail }}
          chartProps={chartProps}
        />
      )
    }
    if (id === 'ticket') {
      // No full screen of its own: see TicketWidget.
      return (
        <TicketWidget
          key="ticket"
          frame={{ ...frameFor('ticket'), onFull: null }}
          ticketProps={sideProps}
          onHide={full === 'chart' ? null : () => setTicketHidden(true)}
        />
      )
    }
    if (id === 'book') {
      return <LiveOrderBook key="book" frame={frameFor('book')} {...sideProps} />
    }
    if (id === 'trades') {
      return (
        <LiveTradesTape
          key="trades"
          frame={frameFor('trades')}
          symbol={tapeSymbol}
          setSymbol={setTapeSymbol}
          link={tapeLink}
          venue={account.venue}
          watch={watchShown}
          inst={instBySym[tapeSymbol]}
          min={tapeMin}
          setMin={setTapeMin}
          max={tapeMax}
          setMax={setTapeMax}
          unit={tapeUnit}
          side={tapeSide}
          setSide={setTapeSide}
          setUnit={setTapeUnit}
          tipFor={tipFor}
        />
      )
    }
    if (id === 'funding') {
      return (
        <LiveFundingStats
          key="funding"
          frame={frameFor('funding')}
          symbol={fundingSymbol}
          setSymbol={setFundingSymbol}
          link={fundingLink}
          venue={account.venue}
          watch={watchShown}
          inst={instBySym[fundingSymbol]}
        />
      )
    }
    if (id === 'wallets') {
      return (
        <Wallets
          key="wallets"
          frame={frameFor('wallets')}
          wallets={wallets}
          setWallets={setWallets}
          // Their markets are Hyperliquid's; charted only where the desk is.
          onChart={account.venue === 'hyperliquid' && active ? (s) => updatePane(active.id, { symbol: s }) : null}
          tipFor={tipFor}
        />
      )
    }
    return null
  }

  // The row as drawn: the columns, and a new widget on the pointer held open
  // at the gap it is over, as wide as it will be. See DockGhost.
  const dockColumns = shownDock.map(renderColumn)
  const adding = placement.session
  if (adding?.mode === 'add' && adding.started && adding.gap != null) {
    dockColumns.splice(adding.gap, 0, (
      <DockGhost key="dock-ghost" id={adding.id} width={widthOf[adding.id]?.[0]} idle={Boolean(adding.stack)} />
    ))
  }

  // The worst venue reading, `worstStatus`, is added by LiveHeader from the
  // store, which is why it is handed the panes and the socket.
  const headerProps = {
    me,
    account, online, silentMs,
    activeSymbol, arm, staged,
    dock: shownDock, onAddWidget: addWidget, roomFor,
    canArrange, onArrangeLocked: arrangeLocked,
    setConnectVenue, setShowExchanges: openExchanges,
    tipFor,
    balanceDetails,
    view,
    onBack: () => go(PAGES.terminal),
    watchProps,
  }

  return (
    <MarketContext.Provider value={store}>
    <PhoneContext.Provider value={phone}>
    <div className={`app${profile ? ' app-profile' : ''}${phone ? ' app-phone' : ''}`} ref={appRef}>
      {phone ? (
        <LiveHeader as={PhoneHeader} panes={panes} venueRef={venueRef} send={send} {...headerProps} />
      ) : (
      <LiveHeader
        as={TerminalHeader}
        panes={panes} venueRef={venueRef} send={send}
        me={me}
        account={account} online={online} silentMs={silentMs}
        activeSymbol={activeSymbol} arm={arm} staged={staged}
        dock={shownDock} onAddWidget={addWidget} roomFor={roomFor}
        canArrange={canArrange} onArrangeLocked={arrangeLocked}
        setConnectVenue={setConnectVenue} setShowExchanges={openExchanges}
        tipFor={tipFor}
        balanceDetails={balanceDetails}
        view={view}
        watchProps={watchProps}
        onBack={() => go(PAGES.terminal)}
        sizeProps={ticketOff ? {
          instrument: activeInstrument, balance: sizingBalance,
          leverage, onLeverage: setLeverage, onLeverageDone: saveLeverage,
          qty: sizeUsd, onQty: setSizeUsd, disabled: !canTrade,
          onShow: () => setTicketHidden(false),
        } : null}
      />
      )}

      {/* The profile in place of the desk, under the same header. The desk
          stays mounted behind it, hidden, so coming back finds every chart
          where it was rather than drawing them again from nothing. */}
      {profile && (
        <Profile
          me={me}
          loading={meLoading}
          account={account}
          challenge={challenge}
          tipFor={tipFor}
        />
      )}

      {/* The phone's arrangement of the same four parts, one at a time behind
          a tab bar. See features/phone/PhoneDesk.jsx. */}
      {phone ? (
        <PhoneDesk
          hidden={profile}
          chartProps={chartProps}
          sideProps={sideProps}
          blotterProps={blotterProps}
          watchProps={watchProps}
          marketProps={{
            panel: phonePanel,
            setPanel: setPhonePanel,
            onShown: setPhoneMarketOn,
            // The phone's widgets read the one chart it draws, so their pair is shown
            // and cannot be changed there.
            book: { pairLocked: true, bookLink: null },
            tape: {
              symbol: activeSymbol, pairLocked: true, venue: account.venue,
              watch: watchShown, inst: instBySym[activeSymbol],
              min: tapeMin, setMin: setTapeMin, max: tapeMax, setMax: setTapeMax,
              unit: tapeUnit, setUnit: setTapeUnit, side: tapeSide, setSide: setTapeSide, tipFor,
            },
            funding: {
              symbol: activeSymbol, pairLocked: true, venue: account.venue,
              watch: watchShown, inst: instBySym[activeSymbol],
            },
          }}
          drawProps={drawProps}
          themeProps={themeProps}
          staged={staged}
          fireArmed={fireArmed}
          canTrade={canTrade}
          priceDp={instBySym[activeSymbol]?.price_dp ?? 1}
        />
      ) : (
      <main className="terminal" hidden={profile}>
        {/* The row of widgets, in the reader's order. See dock/dock.js. */}
        <div className={`dock${dockOver ? ' dock-over' : ''}`} ref={dockRef}>
          {dockColumns}
        </div>

        {/* Under every widget, the full width of the desk, and not one of
            them: it cannot be moved or closed. This panel lists every venue
            and every market, and it needs the width to read ten columns of
            figures. Widgets go above it. */}
        <LiveBlotter {...blotterProps} />
      </main>
      )}

      <DockPlacer session={placement.session} />

      <Exchanges
        account={account}
        me={me}
        open={showExchanges}
        initialVenue={connectVenue}
        onClose={() => setShowExchanges(false)}
      />


      {/* Removing a target and stop, asked before it is sent. See clearProtection. */}
      {clearing && (
        <ConfirmDialog
          title="Remove TP/SL"
          scope={clearing.symbol}
          detail={clearing.pending
            ? 'The order stays on the book, and what it opens will have no TP or SL.'
            : 'The position stays open with no TP or SL.'}
          action="Remove"
          onConfirm={confirmClear}
          onClose={cancelClear}
        />
      )}

      {/* Removing every drawing on a symbol, asked in the terminal's own
          dialog rather than the browser's. See askClearDrawings. */}
      {wiping && (
        <ConfirmDialog
          title="Remove all drawings"
          scope={wiping.symbol}
          detail={`All ${wiping.n} drawings on this symbol will be removed.`}
          action="Remove"
          onConfirm={() => { clearDrawings(wiping.symbol); setWiping(null) }}
          onClose={() => setWiping(null)}
        />
      )}

      {/* What the exchange said. Every one of these is triggered by a frame
          from the venue's private stream, never by the chart crossing a line. */}
      <Toasts toasts={account.toasts} onDismiss={account.dismiss} />

      <Tip tip={tip} />

    </div>
    </PhoneContext.Provider>
    </MarketContext.Provider>
  )
}

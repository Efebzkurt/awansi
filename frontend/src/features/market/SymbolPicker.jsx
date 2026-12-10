import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { loadSymbols } from '../../shared/api/market.js'
import TextField from '../../shared/ui/TextField.jsx'
import Segmented from '../../shared/ui/Segmented.jsx'
import { shownSymbol, symbolOnVenue } from '../../shared/lib/symbol.js'
import { classFilters, classOf } from '../../shared/lib/assetClass.js'

// Which quote asset a coin's contracts are offered in first.
//
// Depth, in the order it actually runs. USDT is the book everybody
// trades, USDC is the real second one, and the rest are a long way behind: USD1
// and U are quoted in tokens most accounts hold none of, and ETHBTC is margined
// in BTC. Ranked rather than sorted alphabetically because the alphabet has no
// opinion about liquidity, and it happened to put BTCU and BTCUSD1 ahead of
// BTCUSDC, which is three thin markets before the one somebody wanted.
const QUOTE_RANK = { USDT: 0, USDC: 1 }
const quoteRank = (s) => (QUOTE_RANK[String(s.quote || '').toUpperCase()] ?? 2)

// The order contracts for the same coin should be read in.
//
// By coin first, so every contract on one asset lands together, then the main
// list ahead of a builder exchange's market with the same ticker, then by the
// rank above. Sorting on the whole symbol put BTCUSDC above BTCUSDT, leading
// with the thinner book on rows that differ by a single character.
//
// Exported because a comparator is the kind of thing a test can hold, and the
// picker itself has no harness here.
export function byMarket(a, b) {
  const base = String(a.base || '').localeCompare(String(b.base || ''))
  if (base !== 0) return base
  const dex = String(a.dex || '').localeCompare(String(b.dex || ''))
  if (dex !== 0) return dex
  if (quoteRank(a) !== quoteRank(b)) return quoteRank(a) - quoteRank(b)
  return String(a.symbol).localeCompare(String(b.symbol))
}

/**
 * `only`, where given, is the markets the list is held to, in the order they
 * are listed: a widget linked to the charts offers only the charts' pairs.
 * `head` is drawn above the search, for the control that decides that.
 * `full` makes the list the whole screen, with a title and a close cross of
 * its own: the phone's chart and watchlist, where a sheet over the bottom
 * half was a short window to scroll for one of several hundred markets.
 * `title` is what that head says.
 */
export default function SymbolPicker({ value, onPick, onClose, watchlist = null, venue = '', only = null, head = null, full = false, title = 'Markets' }) {
  const [all, setAll] = useState([])
  const [q, setQ] = useState('')
  // Which kind of market is listed: all, or one class (crypto, stocks...).
  const [kind, setKind] = useState('all')
  const [error, setError] = useState(null)
  const [cursor, setCursor] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    loadSymbols(venue).then(setAll).catch((e) => setError(String(e.message || e)))
    inputRef.current?.focus()
  }, [venue])

  const filters = useMemo(() => classFilters(all), [all])
  const onlyKey = only ? only.join(',') : ''
  const shown = useMemo(() => {
    const list = kind === 'all' || onlyKey ? all : all.filter((s) => classOf(s) === kind)
    if (!onlyKey) return list
    const want = onlyKey.split(',')
    const bySym = Object.fromEntries(list.map((s) => [String(s.symbol), s]))
    return want.map((sym) => bySym[sym]).filter(Boolean)
  }, [all, kind, onlyKey])

  const found = useMemo(() => {
    const needle = q.trim().toUpperCase()
    // Held to a few markets, they are listed as given, with no headings: the
    // charts' pairs, biggest chart first.
    if (!needle && onlyKey) return { rows: shown, pins: 0 }
    if (!needle) {
      // No query: the watchlist first, in the order you keep it, then every other
      // instrument the venue lists, alphabetically.
      //
      // The list is still all of them, this reaches a market you have not decided
      // to keep yet, and that is the whole reason it is not just the watchlist. What
      // the twenty at the top buy is that the common case is a scroll of nothing:
      // the market you want next is usually one you already said you cared about,
      // and it was previously somewhere in five hundred rows sorted by spelling.
      //
      // Without a watchlist to put first (the picker that adds to the
      // watchlist passes none) nothing leads: the list is every market, under
      // no heading. It used to pin five majors as Popular, which in the
      // watchlist's own picker was a second list nobody had asked for.
      // On this exchange's own contracts: a row saved on another exchange
      // names BTCUSDT, this one lists BTCUSDC, and the same coin is what was
      // meant. See symbolOnVenue.
      const bySym = Object.fromEntries(all.map((s) => [s.symbol, s]))
      const order = new Map()
      const pins = (watchlist || [])
        .map((r) => String(r.symbol))
        .map((sym) => symbolOnVenue(sym, bySym) || sym)
      pins.forEach((sym, i) => { if (!order.has(sym)) order.set(sym, i) })

      const mine = []
      const rest = []
      for (const s of shown) {
        if (order.has(String(s.symbol))) mine.push(s)
        else rest.push(s)
      }
      mine.sort((a, b) => order.get(String(a.symbol)) - order.get(String(b.symbol)))
      rest.sort(byMarket)
      // How many rows lead, and what to call them. Searching returns none: a
      // result set is one list ranked by how well it matched, and a heading
      // across it would be claiming a division that is not there.
      return {
        rows: [...mine, ...rest],
        pins: mine.length,
        pinsTitle: 'Watchlist',
      }
    }
    // Prefix matches before contains: typing "ETH" should not bury ETHUSDT
    // under every symbol with those letters somewhere in the middle.
    // A market's name counts as well as its ticker: "tesla" finds TSLA.
    const starts = []
    const has = []
    for (const s of shown) {
      const sym = String(s.symbol)
      const name = String(s.name || '').toUpperCase()
      if (sym.startsWith(needle) || s.base?.toUpperCase().startsWith(needle) || name.startsWith(needle)) starts.push(s)
      else if (sym.includes(needle) || name.includes(needle)) has.push(s)
    }
    // Sorted inside each bucket, which they were not: the order was whatever
    // /api/symbols happened to return, and typing "btc" put BTCUSDC above
    // BTCUSDT because that is how the venue spells them. A search for a coin
    // should lead with the contract that trades it.
    starts.sort(byMarket)
    has.sort(byMarket)
    return { rows: [...starts, ...has], pins: 0 }
  }, [all, shown, q, watchlist, onlyKey])

  const matches = found.rows

  useEffect(() => { setCursor(0) }, [q, kind])

  // Keep the highlighted row in view while arrowing through a long list.
  useEffect(() => {
    const el = listRef.current?.querySelector('.sym-row.on')
    el?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor((c) => Math.min(c + 1, matches.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor((c) => Math.max(c - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const pick = matches[cursor]
      if (pick) onPick(String(pick.symbol))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <div className={`sym-menu pop-surface${full ? ' sym-full' : ''}`} onKeyDown={onKey}>
      {full && (
        <div className="dlg-head sym-full-head">
          <span className="micro">{title}</span>
          <button type="button" className="dlg-x" onClick={onClose} aria-label="close">&times;</button>
        </div>
      )}
      {head}
      <TextField
        ref={inputRef}
        className="sym-input"
        placeholder="Search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        spellCheck={false}
      />

      {/* Only when there is more than crypto to choose between. */}
      {filters.length > 2 && !onlyKey && (
        <Segmented
          className="sym-kinds"
          label="Kind of market"
          options={filters}
          value={kind}
          onChange={setKind}
        />
      )}

      {error && <div className="sym-error">{error}</div>}

      <div className="sym-list" ref={listRef}>
        {/* Two different silences. A search with no match is an answer and
            says so in words; a list that has not arrived is a wait, and is
            drawn as the rows it is about to be. */}
        {matches.length === 0 && !error && (all.length ? (
          <div className="sym-empty dim">No Match</div>
        ) : (
          <div className="sym-skel" role="status" aria-label="loading symbols">
            {Array.from({ length: 9 }, (_, i) => <i className="skel" key={i} />)}
          </div>
        ))}
        {/* Every match, not a page of them.
            This was capped at 200 rows, which on a venue listing several
            hundred perpetuals
            meant the watchlist and then everything up to about the letter F,
            and no sign that the rest existed, because the list simply stopped
            mid-alphabet inside a scroller. A symbol you could not spell was a
            symbol you could not reach.
            The cap was there for paint cost, and it is not needed: these are two
            spans in a button, the list is inside a 280px scroller, and the
            browser lays out five hundred of them in a frame. */}
        {matches.map((s, i) => (
          <Fragment key={s.symbol}>
            {/* What you keep, then everything else, each under its name in
                the same voice as the other lists' headings (Time, Range). The
                pinned rows are your watchlist; with none, there are no
                headings at all. */}
            {i === 0 && found.pins > 0 && (
              <div className="pick-head" role="presentation">{found.pinsTitle}</div>
            )}
            {i === found.pins && found.pins > 0 && (
              <div className="pick-head pick-head-rule" role="presentation">All markets</div>
            )}
            <button
              className={`sym-row ${i === cursor ? 'on' : ''} ${s.symbol === value ? 'current' : ''}`}
              onMouseEnter={() => setCursor(i)}
              onClick={() => onPick(String(s.symbol))}
            >
              {/* Every row in one form, TSLAUSDC beside BTCUSDC: the wire's
                  exchange prefix, XYZ:, is left off. The ticker beside it and
                  never a name: the coins carry none here, so ANT read
                  Anthropic beside a BTC that read BTC, and a name is this
                  project's reading where the ticker is the venue's own word.
                  A name still finds its ticker in the search. Where a ticker
                  is on both lists (GOLD), the kind filter tells them apart. */}
              {/* One line, and what does not fit on it is not shown: the base
                  and the quote go together, leaving the ticker alone, on a
                  picker too narrow for all three. See .sr-fit. */}
              <span className="sr-fit">
                <span className="sr-sym">{shownSymbol(s.symbol)}</span>
                <span className="sr-tail">
                  <span className="sr-base dim">{s.base}</span>
                  {/* What it is margined in, as its own field. Two contracts
                      for one coin are otherwise two rows differing by a single
                      character in the middle of the longer one, and which
                      currency a market takes is the difference that decides
                      whether this account can trade it at all. */}
                  <span className="sr-quote dim">{s.quote}</span>
                </span>
              </span>
            </button>
          </Fragment>
        ))}
      </div>
    </div>
  )
}

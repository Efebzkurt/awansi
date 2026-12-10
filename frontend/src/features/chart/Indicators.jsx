import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Dialog from '../../shared/ui/Dialog.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import { loadFavs, saveFavs } from './lib/favourites.js'
import { CATALOGUE, describe, matchRank } from './lib/catalogue.js'
import { GroupEntry, Entry } from './IndicatorRows.jsx'
import TextField from '../../shared/ui/TextField.jsx'

// The indicator dialog.
//
// In the middle of the window rather than clinging to an edge. Choosing an indicator is
// a thing you stop to do, you are reading what is on offer, setting a period, deciding
// between two of them, and a strip hinged off the rail made that a job done in a
// corner while the chart carried on underneath.
//
// The search box is there for the same reason it is on every other platform's version of
// this dialog: the list is the content. Six entries do not need filtering, but the habit
// of typing the first three letters of what you want is one people already have, and a
// box that answers it costs nothing.
export default function Indicators({ value, onChange, onClose, onArm, anchored = 0, onClearAnchored }) {
  const [q, setQ] = useState("")
  const [tip, tipFor] = useTips()
  const searchRef = useRef(null)
  const [favs, setFavs] = useState(loadFavs)

  const toggleFav = (key) => {
    setFavs((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      saveFavs(next)
      return next
    })
  }

  // Focus lands in the search on open, because typing is what you came here to do.
  useEffect(() => { searchRef.current?.focus() }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      // Escape clears a query before it closes the dialog. Losing the whole dialog
      // because you wanted to start the search again is the kind of thing that teaches
      // people not to press Escape.
      if (q) setQ('')
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [q, onClose])

  // The list, in three sections: what you starred, what is drawn, everything
  // else.
  //
  // Favourites lead because they are the answer to "the thing I always turn
  // on", which is the most common reason this dialog opens at all. Then what is
  // already on the chart, because the second most common reason is changing a
  // period or switching one off, and that used to mean reading down fourteen
  // rows to find the three that were lit. Then the rest.
  //
  // The first two are copies, not moves. Every indicator stays under All
  // Indicators, ticked or starred as it is, and also appears under Favourites
  // while starred and under Open Indicators while drawn. A row that left All
  // Indicators the moment it was ticked took the reader's place in the list with
  // it: the rows below it closed up, and the next one they meant to look at was
  // somewhere else. See keepPlace for the rows added above.
  // The settings as the list reads them. A row that arms a drawing tool has
  // no setting of its own, so its box is lit by what it has drawn on this
  // chart: ticked while an anchored VWAP is on it, the way any other row is
  // ticked while its line is.
  const view = useMemo(
    () => (onArm ? { ...value, avwap: { ...value.avwap, on: anchored > 0 } } : value),
    [value, onArm, anchored],
  )

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    // A row that arms a drawing tool only where there is a tool to arm.
    // Without one it would put the dialog down and do nothing else.
    let list = onArm ? CATALOGUE : CATALOGUE.filter((c) => !c.arms)
    const rank = new Map()
    if (needle) {
      const words = needle.split(/\s+/)
      for (const c of list) {
        const args = (c.group || [c.key]).map((k) => describe(view[k])).join(' ')
        const r = matchRank(c, words, args)
        if (r != null) rank.set(c.key, r)
      }
      list = list.filter((c) => rank.has(c.key))
    }
    const fav = []
    const on = []
    const all = []
    for (const c of list) {
      if (favs.has(c.key)) fav.push({ c, section: 'Favourites' })
      if (isLit(c, view)) on.push({ c, section: 'Open Indicators' })
      all.push({ c, section: 'All Indicators' })
    }
    // By name inside each section. The catalogue's own order was a reading
    // order, the ones worth meeting first, then the rest, which is an
    // argument to make once and a list to hunt through every time after. Thirty
    // one rows is past the point where somebody scans them; they look for the
    // one they came for, and alphabetical is where they look. While searching,
    // the closer match first and alphabetical among equals; see matchRank.
    const byName = (x, y) =>
      (rank.get(x.c.key) ?? 0) - (rank.get(y.c.key) ?? 0) || x.c.name.localeCompare(y.c.name)
    return [...fav.sort(byName), ...on.sort(byName), ...all.sort(byName)]
  }, [q, view, favs, onArm])

  // The row a press landed on, and where on screen it was.
  //
  // Ticking or starring a row adds a copy of it to a section above, so
  // everything under that section moves down a row, the row that was pressed
  // included. After the list is laid out again it is scrolled by exactly that
  // much, which leaves the pressed row under the pointer and the rest of the
  // list where the reader left it. Forgotten on the next frame, so a press that
  // changed nothing cannot move a later redraw.
  const listRef = useRef(null)
  const pressed = useRef(null)
  const keepPlace = (e) => {
    const row = e.target.closest?.('[data-row]')
    if (!row) return
    pressed.current = { id: row.dataset.row, top: row.getBoundingClientRect().top }
    requestAnimationFrame(() => { pressed.current = null })
  }
  useLayoutEffect(() => {
    const at = pressed.current
    const list = listRef.current
    if (!at || !list) return
    pressed.current = null
    const row = list.querySelector(`[data-row="${CSS.escape(at.id)}"]`)
    if (row) list.scrollTop += row.getBoundingClientRect().top - at.top
  }, [shown])

  const set = (key, patch) => onChange({ ...value, [key]: { ...value[key], ...patch } })

  // Ticking picks up the tool and puts the dialog down, since the one thing
  // left to choose is a candle and the dialog is covering them. The chart says
  // so until one is clicked; see the hint in Chart.jsx. Unticking takes this
  // chart's anchored VWAPs off it.
  const arm = (c, patch) => {
    if (patch.on) {
      onArm(c.arms)
      onClose()
    } else {
      onClearAnchored?.()
    }
  }

  return (
    <Dialog
      label="indicators"
      onClose={onClose}
      headClassName="ind-top"
      head={(
        <TextField
          ref={searchRef}
          className="ind-search"
          type="text"
          value={q}
          placeholder="Search"
          onChange={(e) => setQ(e.target.value)}
          // The order keys are live on this window. Without this, typing an "s" into
          // the box is a keystroke the entry handler also sees.
          onKeyDown={(e) => e.stopPropagation()}
        />
      )}
    >
      <div className="ind-list" ref={listRef} onClickCapture={keepPlace}>
        {shown.map(({ c, section }, i) => (
          <div key={`${section}:${c.key}`} data-row={`${section}:${c.key}`}>
            {/* One heading per section, on the first row that belongs to it.
                The list is already grouped, so a row heads its section
                exactly when the row above it was in a different one. */}
            {(i === 0 || shown[i - 1].section !== section) && (
              <div className="ind-head">{section}</div>
            )}
            {c.group ? (
              <GroupEntry
                c={c}
                value={value}
                set={set}
                tipFor={tipFor}
                fav={favs.has(c.key)}
                onFav={() => toggleFav(c.key)}
              />
            ) : (
              <Entry
                c={c}
                v={view[c.key]}
                // A row that arms a tool arms it from its box; its gear still
                // writes settings like any other row's.
                set={(patch) => (c.arms && 'on' in patch ? arm(c, patch) : set(c.key, patch))}
                tipFor={tipFor}
                fav={favs.has(c.key)}
                onFav={() => toggleFav(c.key)}
              />
            )}
          </div>
        ))}
        {shown.length === 0 && (
          <p className="ind-empty dim">
            Nothing matches &ldquo;{q}&rdquo;. The list is short on purpose: what
            is missing is missing because it cannot be computed exactly from the data
            this terminal holds.
          </p>
        )}
      </div>

      {/* Where the panel says what it can and cannot promise about its own
          output. It used to claim the numbers could only be wrong if the
          exchange was, which is a stronger thing to say than anybody can check,
         there is arithmetic of ours between the exchange's prices and the
          line on the screen, and arithmetic has bugs. */}
      <p className="ind-note dim">
        These are drawn from the prices the exchange reports, and we work hard to
        get them right. We cannot guarantee it. Charts and indicators here may be
        wrong, and we are not responsible for decisions made on them. Check
        anything you are about to trade on against your exchange, and tell us if
        you find something that does not add up.
      </p>

      <Tip tip={tip} />
    </Dialog>
  )
}

// Whether anything in a row is on. A row may hold three switches, see
// GroupEntry, and one of them lit is enough to call the row lit.
function isLit(c, value) {
  return (c.group || [c.key]).some((k) => value[k]?.on)
}

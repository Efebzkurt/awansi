import { useRef, useState } from 'react'
import SelectButton from './SelectButton.jsx'
import SymbolPicker from '../../features/market/SymbolPicker.jsx'
import { useClickOutside } from '../lib/dismiss.js'
import Checkbox from './Checkbox.jsx'
import { shownSymbol } from '../lib/symbol.js'

/**
 * Which market a widget reads, on a row of its own at the head of the
 * widget's body: the pair on a boxed select, and the market search hung under
 * it, as wide as the widget, so it never runs off the side of the window.
 *
 * The widget's own pair rather than the chart's. A widget standing on its own
 * cannot be steered by a press somewhere else on the desk. The book, the
 * trades and the funding each read one.
 *
 * `label` is what the button says to a screen reader, after the pair.
 *
 * `link`, where given, is the widget's tie to the charts, {on, set, pairs}:
 * ticked at the head of the search, the list holds only the pairs the charts
 * are on, and the widget follows them. Unticked it is every market, as before.
 *
 * `only`, where given, holds the list to those pairs with no way to widen it:
 * the ticket's, which only ever trades a market a chart is on.
 *
 * `locked` shows the pair and offers no other: the phone's widgets, which
 * read the one chart the phone draws and nothing else, and the ticket, which
 * trades the market its chart is on. Its name alone, in the bold of a heading
 * and no box, so nothing about it looks like it could be pressed.
 * `onPress`, with `locked`, is where pressing the name goes: on the phone's
 * Market tab, to the chart of it. Still the name and no box: it leads
 * somewhere, it does not choose anything.
 */
export default function PairSelect({ symbol, onPick, venue, watch, label = "change the widget's market", className = '', link = null, only = null, locked = false, onPress = null }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useClickOutside(ref, () => setOpen(false), open)
  if (locked) {
    const cls = `pair-select pair-select-locked${className ? ` ${className}` : ''}`
    return onPress ? (
      <button type="button" className={`${cls} pair-select-go`} onClick={onPress} aria-label={`${shownSymbol(symbol)}, open its chart`}>
        {shownSymbol(symbol)}
      </button>
    ) : (
      <div className={cls}>{shownSymbol(symbol)}</div>
    )
  }
  return (
    <div className={`pair-select${className ? ` ${className}` : ''}`} ref={ref}>
      <SelectButton
        className="sel-btn pair-select-btn"
        open={open}
        aria-label={`${symbol}, ${label}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="pair-select-sym">{symbol}</span>
      </SelectButton>
      {open && (
        <SymbolPicker
          value={symbol}
          venue={venue}
          watchlist={watch}
          only={only || (link?.on ? link.pairs : null)}
          head={link ? (
            <Checkbox className="pair-link" checked={!!link.on} onChange={link.set}>
              Pairs open on the chart
            </Checkbox>
          ) : null}
          onPick={(s) => { setOpen(false); onPick(s) }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

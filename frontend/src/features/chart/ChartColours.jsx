import { useState } from 'react'
import { MARKS, MARK_DEFAULTS } from './lib/theme.js'
import { useEscape } from '../../shared/lib/dismiss.js'
import Dialog from '../../shared/ui/Dialog.jsx'
import ResetButton from '../../shared/ui/ResetButton.jsx'
import Swatch from './Swatch.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'

/**
 * Every mark on the chart, and what colour it is drawn in.
 *
 * The theme panel sets the chart: two candle colours, their borders, and the
 * ground, and on its second tab the indicators. That is the right size for a
 * panel hanging off a button, and it is the whole of what most people ever
 * change. It is not the whole of what is on
 * screen. A stop, a target, an order waiting at a price, the dotted lines that
 * follow the mouse: each of those is a mark with a meaning, and which colour
 * carries that meaning is as much a reading preference as which green a rising
 * candle is.
 *
 * So the panel keeps the five and this takes the rest, on the shape the
 * indicators dialog already established: a scrim, a dialog in the middle of the
 * window, and rows you read down. The panel is where you glance; this is where
 * you stop and set something up.
 *
 * Grouped by what the mark belongs to rather than listed flat. Eleven swatches
 * in one column is a list to be searched; four short groups is four questions,
 * and the reader is only ever asking one of them.
 */
const GROUPS = [
  {
    title: 'The Trade',
    rows: [
      { k: 'bid', label: 'Take Profit', hint: 'The target line, its box and its tag' },
      { k: 'ask', label: 'Stop Loss', hint: 'The stop line, its box and its tag' },
      { k: 'entry', label: 'Order', hint: 'An entry you have placed or are placing, before it fills' },
      { k: 'entryFilled', label: 'Position', hint: 'The entry once it has filled and money is on' },
      { k: 'liq', label: 'Liquidation', hint: 'Where the venue takes the position away, or would take a planned one' },
    ],
  },
  {
    title: 'The Chart',
    rows: [
      { k: 'cross', label: 'Crosshair', hint: 'The dotted lines that follow the pointer' },
      { k: 'draw', label: 'Drawings', hint: 'Trend lines, rays and boxes you draw yourself' },
      { k: 'drawSel', label: 'Selected Drawing', hint: 'The one a click has hold of' },
    ],
  },
  {
    // Not a thing on the chart but the writing on the things, which is why it is
    // its own group rather than another two rows above. A filled tag picks
    // between these two by how light the colour under it is, so neither of them
    // is a mark you will see on its own.
    title: 'Writing on Filled Marks',
    rows: [
      { k: 'inkLight', label: 'Ink on Dark', hint: 'What a stop, a position and any dark tag are written in' },
      { k: 'inkDark', label: 'Ink on Light', hint: 'What a target and any light tag are written in' },
    ],
  },
]

export default function ChartColours({ colours, onColours, onClose }) {
  const [tip, tipFor] = useTips()

  // The way every chart panel works: each colour shows on the chart as it is
  // picked, and Save, a click outside, the cross or Escape keeps it. Cancel
  // puts back what the marks were when this opened, a mark that had no
  // colour of its own going back to having none.
  const [before] = useState(() => Object.fromEntries(MARKS.map((k) => [k, colours[k]])))
  const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase()
  const dirty = MARKS.some((k) => !same(colours[k], before[k]))
  const cancel = () => {
    if (dirty) onColours(before)
    onClose?.()
  }
  useEscape(() => onClose?.())

  // These marks only. The candle colours are the panel's to reset and
  // have their own way back there, and a button in here that quietly
  // took them with it would be answering a question this dialog never
  // asked.
  //
  // Cleared rather than set back. Writing the defaults in would put
  // today's values into this pane for good: a colour that changed in a
  // later version would reach everyone except the people who had once
  // pressed reset, which is the wrong way round. An absent mark falls
  // through to MARK_DEFAULTS every time it is drawn, so clearing is what
  // "back to default" actually means. Undefined is how a patch says a
  // key is not set, since JSON drops it on the way to storage.
  //
  // Always on the dialog, like the panel's own reset. It used to appear
  // only once a mark had been moved, which put the way back somewhere
  // nobody could find it until after they had gone looking for it: you
  // open this to change a colour, and the control that undoes the
  // change was not on screen at the moment you decided to make it.
  const reset = () => onColours(Object.fromEntries(MARKS.map((k) => [k, undefined])))

  return (
    <Dialog
      title="Lines & Tags"
      label="lines and tags colours"
      onClose={onClose}
      className="cc-dialog"
      actions={(
        <ResetButton
          label="Reset to defaults"
          tipFor={tipFor}
          onClick={reset}
        />
      )}
    >
      <div className="cc-body">
        {GROUPS.map((g) => (
          <div className="cc-group" key={g.title}>
            <div className="sub-head">{g.title}</div>
            {g.rows.map((r) => (
              <Swatch
                key={r.k}
                tip={tipFor}
                label={r.label}
                hint={r.hint}
                value={colours[r.k] || MARK_DEFAULTS[r.k]}
                onChange={(v) => onColours({ [r.k]: v })}
              />
            ))}
          </div>
        ))}
      </div>

      {/* Cancel, then Save on its right in white, as every dialog's keep
          button is. The way back to the defaults is the icon in the head,
          beside the close. */}
      <div className="dlg-actions">
        <button type="button" className="dlg-btn" onClick={cancel}>Cancel</button>
        <button type="button" className="dlg-btn dlg-primary" onClick={() => onClose?.()} disabled={!dirty}>Save</button>
      </div>

      <Tip tip={tip} />
    </Dialog>
  )
}

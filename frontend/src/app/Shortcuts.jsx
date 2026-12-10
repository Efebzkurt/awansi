import { useRef, useState } from 'react'
import { TOOLS } from '../features/chart/lib/drawings.js'
import { Icon } from '../shared/ui/Icons.jsx'
import { useClickOutside } from '../shared/lib/dismiss.js'
import { Tip, useTips } from '../shared/ui/Tip.jsx'
import IconButton from '../shared/ui/IconButton.jsx'

// Two groups, because the two halves of this keyboard answer different
// questions. The entry keys are about risk and arm something; the drawing keys
// are all Alt-something and cost nothing to get wrong.
//
// Written as sequences rather than as a list of keys.
//
// It used to have a row for L and separate rows for the clicks, each explaining
// itself in a note. Set out like that the clicks read as things you could do on
// their own, a double-click that retypes a level looks available to anybody
// with a mouse, when in fact nothing on the chart answers a click until an
// entry has been armed. A row that starts at the key and walks to the outcome
// cannot be misread that way, so `keys` is now the order to press them in and
// the word between them is drawn.
const SECTIONS = [
  {
    title: 'Entry',
    // Read before the rows, because it is the sentence they are all variations
    // of: nothing here happens until something is armed.
    lead: 'Arm first, then aim. A click on the chart does nothing until L or M is armed.',
    rows: [
      {
        keys: ['L', 'Left click'], what: 'Plan a long where you click',
        note: 'Draws the entry with a target and a stop, and sends nothing yet',
      },
      {
        keys: ['L', 'Right click'], what: 'Plan a short where you click',
        note: 'The same, the other way up',
      },
      {
        keys: ['Right click again'], what: 'Send the plan',
        note: 'Right click on either side, long or short, once the plan is drawn',
      },
      {
        keys: ['Click through the market'], what: 'A stop entry instead of a limit',
        note: 'Long above it or short below it: in only once price goes there',
      },
      {
        keys: ['Drag a line'], what: 'Move the entry, the target or the stop',
        note: 'The entry only while nothing has filled at it',
      },
      {
        keys: ['Double-click a line'], what: 'Retype what that level is worth',
        note: 'The size changes to make the figure true, and it asks before it does',
      },
      {
        keys: ['Drag the chart'], what: 'Pan, with the plan left where it is',
        note: 'Arranging one means looking at it against the chart',
      },
      {
        keys: ['Esc'], what: 'Discard the plan',
        note: 'The only thing that throws one away',
      },
      {
        keys: ['Gear', 'Add TP / SL'], what: 'Draw a target or a stop on a position or order',
        note: 'One follows the cursor; both at once are drawn to drag',
      },
      {
        keys: ['Right click'], what: 'Send the target and stop you added',
        note: 'Esc throws them away instead',
      },
      {
        keys: ['M', 'W'], what: 'Plan a long at the market',
        note: 'M arms, W draws it at the live price',
      },
      {
        keys: ['M', 'S'], what: 'Plan a short at the market',
        note: '',
      },
      {
        keys: ['W again'], what: 'Send the market order',
        note: 'S sends a short the same way: two presses, so neither is a slip',
      },
      { keys: ['Esc'], what: 'Disarm', note: 'Or tap L / M again' },
      { keys: ['Del'], what: 'Remove the TP and SL on the selected position', note: 'The position stays open' },
      {
        keys: ['Del'], what: 'Take one level off',
        note: 'After clicking that target or stop; the rest of the order stays',
      },
    ],
  },
  {
    title: 'Drawing',
    rows: [
      // Read off the tools themselves, so the rail's tooltips and this list
      // cannot come to disagree about which key draws a fib.
      ...TOOLS.filter((t) => t.key).map((t) => ({
        keys: t.key.split('+').map((k) => (k === 'alt' ? 'Alt' : k)),
        what: t.label,
        note: '',
        // Alt+F is one chord, not "Alt, then F".
        chord: true,
      })),
      { keys: ['Esc'], what: 'Back to the cursor', note: 'Or press the tool key again' },
      { keys: ['Right click'], what: 'Cancel the drawing in progress', note: '' },
      { keys: ['Del'], what: 'Remove the selected drawing', note: 'Click a line to select it' },
    ],
  },
]

// The shortcut list, behind a button rather than printed on the chart.
//
// Hold-to-arm is not discoverable by looking at it, nothing on screen says a
// key does anything until you are already holding it, so there has to be
// somewhere to find out. Top right, next to the mode switch, because those are
// the two controls that change what a keystroke does.
export default function Shortcuts() {
  const [open, setOpen] = useState(false)
  const [tip, tipFor] = useTips()
  const ref = useRef(null)

  useClickOutside(ref, () => setOpen(false), open)

  return (
    <div className="shortcuts" ref={ref}>
      <IconButton
        on={open}
        toggle
        onClick={() => setOpen((o) => !o)}
        label="Keyboard shortcuts"
        tip="Keyboard shortcuts"
        tipFor={tipFor}
        icon={<Icon id="info" size={14} stroke={2} />}
      />

      {open && (
        <div className="sc-menu pop-surface">
          <div className="sc-head">Keyboard</div>
          {SECTIONS.map((sec) => (
            <table className="sc-table" key={sec.title}>
              <tbody>
                <tr>
                  <td className="sc-sub dim" colSpan={2}>{sec.title}</td>
                </tr>
                {sec.lead && (
                  <tr>
                    <td className="sc-lead dim" colSpan={2}>{sec.lead}</td>
                  </tr>
                )}
                {sec.rows.map((r) => (
                  <tr key={`${r.what}:${r.keys.join('+')}`}>
                    <td className="sc-keys">
                      {r.hold && <span className="sc-hold">Hold</span>}
                      {/* "then", spelled out, between the presses. Two chips side
                          by side say nothing about order, and the order is the
                          whole point of every row in this section. A chord is
                          the exception: Alt+F is one press, not two. */}
                      {r.keys.map((k, i) => (
                        <span className="sc-step" key={k}>
                          {i > 0 && (
                            <span className="sc-then">{r.chord ? '+' : 'Then'}</span>
                          )}
                          <kbd>{k}</kbd>
                        </span>
                      ))}
                    </td>
                    <td className="sc-what">
                      {r.what}
                      {r.note && <span className="sc-note dim">{r.note}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          <p className="sc-foot dim">
            Tap L or M and the arm stays up until it fires; hold one and letting
            go disarms. Either way it takes two clicks to send an order, and Esc
            takes it back at any point before the second one.
          </p>
        </div>
      )}

      <Tip tip={tip} />
    </div>
  )
}

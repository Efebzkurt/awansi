import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CATALOGUE } from './lib/catalogue.js'
import { STYLED, TAGGED, TOOLS, restyled, tagShown } from './lib/drawings.js'
import { T } from './lib/theme.js'
import { Check, panelFor, SettingsPanel, widthField } from './IndicatorRows.jsx'
import Scrim from '../../shared/ui/Scrim.jsx'
import Swatch from './Swatch.jsx'
import TextField from '../../shared/ui/TextField.jsx'
import { overlayRoot } from '../../shared/lib/overlay.js'

/**
 * How a line on the chart is drawn, opened by double clicking it.
 *
 * `target` is what was double clicked: an indicator by its key, or a drawing by
 * its id. An indicator gets the panel its gear in the indicators dialog opens,
 * a drawing a smaller one with its colour and thickness. Nothing here changes
 * what a line is computed from, only how it looks, apart from what an
 * indicator's own gear already offers.
 *
 * In the middle of the window over a dimmed page, the way the terminal's other
 * dialogs open, rather than at the pointer: a panel beside the line covered the
 * chart the line was being set against, wherever on it the click landed. Put on
 * the body, so nothing in the chart's own layout can trap a fixed backdrop, or
 * in the full screen chart while there is one, see overlayRoot.
 *
 * Closes itself when what it was opened on goes: an indicator switched off, a
 * drawing deleted.
 *
 * The way the chart theme works: the line shows each change while the panel
 * is open, so it can be judged against the chart, and Save, a click outside
 * or Escape keeps it. Cancel, left of Save, puts the line back the way it was
 * opened.
 */
export default function LineSettings({
  target, indicators, onIndicatorPatch, drawings, onUpdateDrawing, onClose, dp = 2,
  onRestyled,
}) {
  // What the line was when the panel opened, taken once per target. Set
  // during render rather than in an effect, so the first frame already has it.
  // Keyed by what the target names rather than by the object, so a parent
  // that hands down a fresh one each render does not take a new snapshot.
  const name = target ? `${target.kind}:${target.key ?? target.id}` : ''
  const [opened, setOpened] = useState({ name: '', before: null })
  if (opened.name !== name) {
    setOpened({ name, before: target ? currentOf(target, indicators, drawings) : null })
  }

  const panel = target ? panelOf(target, indicators, onIndicatorPatch, drawings, onUpdateDrawing, dp) : null
  if (!panel) return null

  const before = opened.name === name ? opened.before : null
  const now = currentOf(target, indicators, drawings)
  const dirty = !!before && JSON.stringify(now) !== JSON.stringify(before)

  const cancel = () => {
    if (dirty) {
      if (target.kind === 'ind') {
        // A patch merges, so a field set since opening (a colour picked over
        // the default) is cleared by name, then the rest goes back on top.
        const cleared = Object.fromEntries(Object.keys(now || {}).map((k) => [k, undefined]))
        onIndicatorPatch?.(target.key, { ...cleared, ...before })
      } else {
        onUpdateDrawing?.(before)
      }
    }
    onClose?.()
  }

  // Kept, by Save, a click outside or Escape. A drawing whose look changed is
  // offered to the pair's other drawings of its tool; see offerRestyle in
  // ChartGrid. Only once it is kept: asked on every change, a hue dragged
  // round the picker would ask a hundred times.
  const keep = () => {
    if (target.kind !== 'ind') {
      const fields = restyled(before, now)
      if (fields.length) onRestyled?.(now, fields)
    }
    onClose?.()
  }

  return createPortal(
    <Scrim align="center" onClose={keep}>
      <SettingsPanel
        {...panel}
        onClose={keep}
        footer={(
          <div className="dlg-actions">
            <button type="button" className="dlg-btn" onClick={cancel}>Cancel</button>
            <button type="button" className="dlg-btn dlg-primary" onClick={keep} disabled={!dirty}>Save</button>
          </div>
        )}
      />
    </Scrim>,
    overlayRoot(),
  )
}

// The line as it stands: an indicator's settings, or the whole drawing.
function currentOf(target, indicators, drawings) {
  if (target.kind === 'ind') return indicators?.[target.key] || null
  return drawings.find((x) => x.id === target.id) || null
}

// The panel's contents for what was double clicked, or null when it has gone or
// has nothing to set.
function panelOf(target, indicators, onIndicatorPatch, drawings, onUpdateDrawing, dp) {
  if (target.kind === 'ind') {
    const c = CATALOGUE.find((x) => x.key === target.key || x.group?.includes(target.key))
    const v = indicators?.[target.key]
    if (!c || !v) return null
    return panelFor(c, target.key, v, (patch) => onIndicatorPatch?.(target.key, patch))
  }

  const d = drawings.find((x) => x.id === target.id)
  if (!d) return null
  const set = (patch) => onUpdateDrawing?.({ ...d, ...patch })
  // The thickness a drawing is drawn at by default, the same as in paint().
  const base = d.tool === 'fib' ? 1 : 1.5
  // The colour, above the thickness: it is what a drawing's settings are
  // most often opened to change.
  const colour = STYLED.has(d.tool) ? () => (
    <Swatch
      tip={() => ({})}
      // Colour rather than Line: a drawing has one, and "Line" beside a
      // square read as a name rather than as a colour to pick.
      label="Colour"
      hint="The colour it is drawn in"
      value={d.colour || T.draw}
      onChange={(x) => set({ colour: x })}
    />
  ) : null
  return {
    label: TOOLS.find((t) => t.id === d.tool)?.label || 'Drawing',
    // A hairline under the default: a drawing's thinnest was its 1.5 pixels.
    fields: [widthField(base, true)],
    value: { width: d.width ?? base },
    set,
    reset: () => set({ colour: undefined, width: undefined, priceTag: undefined }),
    // A horizontal's price, read and retyped. The level is the whole of what
    // it says, and dragging it to a figure is guesswork a box is not.
    // Both anchors, which a horizontal keeps at the same price; see moveBy.
    lead: TAGGED.has(d.tool) ? () => (
      <>
        <PriceRow
          value={d.a.p}
          dp={dp}
          onSet={(p) => set({ a: { ...d.a, p }, b: { ...d.b, p } })}
        />
        {colour?.()}
      </>
    ) : colour,
    // For a horizontal, whether its price is on the scale. Off is stored as
    // false and on as nothing, the same as a drawing saved before there was a
    // switch; see tagShown.
    extra: TAGGED.has(d.tool) ? () => (
      <Check
        label="Price on scale"
        on={tagShown(d)}
        onChange={(on) => set({ priceTag: on ? undefined : false })}
      />
    ) : null,
  }
}

/**
 * A horizontal's price, as a box to retype.
 *
 * Shown at the pair's own precision, the same figure the tag on the scale
 * reads, and committed on Enter or on leaving the box rather than per
 * keystroke: typing 64000 over 65000 passes through 6 and 64 on the way, and
 * a line that jumped to each of them would leave the chart. Commas are taken,
 * since that is how the scale writes a price and it may be pasted from there.
 * Anything that is not a price above zero puts the figure back.
 */
function PriceRow({ value, dp, onSet }) {
  const shown = Number.isFinite(value) ? value.toFixed(dp) : ''
  const [draft, setDraft] = useState(shown)
  useEffect(() => { setDraft(shown) }, [shown])

  const commit = () => {
    const n = Number(draft.replace(/,/g, '').trim())
    if (!Number.isFinite(n) || n <= 0) { setDraft(shown); return }
    if (n.toFixed(dp) !== shown) onSet(n)
  }

  return (
    <label className="ind-set-row">
      <span>Price</span>
      <TextField
        className="line-price"
        type="text"
        inputMode="decimal"
        value={draft}
        aria-label="Price"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') { setDraft(shown); e.currentTarget.blur() }
          // The panel closes on Escape and the chart moves drawings on the
          // arrows; in here both keys are the box's.
          e.stopPropagation()
        }}
      />
    </label>
  )
}

import Dialog from '../../shared/ui/Dialog.jsx'
import ResetButton from '../../shared/ui/ResetButton.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import { useEscape } from '../../shared/lib/dismiss.js'
import { DEFAULT_SHELF, THEMES } from './lib/theme.js'
import ThemeTile from './ThemeTile.jsx'

/**
 * Every theme on offer, from Browse themes in the chart theme panel.
 *
 * Ours first, then the rest in the order chartthemes.com lists them. Picking
 * one is the same as picking a tile in the panel: the charts show it at once.
 * The corner of each tile puts it on the panel or takes it off, so a theme
 * used every day is one press away and one never used is not in the way; the
 * reset in the head puts the panel back to the six presets.
 *
 * Save keeps it, and so does every other way out, a press outside, the cross
 * and Escape, the way the panel under it behaves. Cancel, left of Save, puts
 * back what the panel showed when this opened.
 */
export default function ThemeLibrary({ current, shelf = DEFAULT_SHELF, onPick, onShelf, onSave, onCancel }) {
  useEscape(onSave)
  const [tip, tipFor] = useTips()
  const kept = new Set(shelf)
  const toggle = (id) => onShelf?.(kept.has(id) ? shelf.filter((x) => x !== id) : [...shelf, id])
  const same = shelf.length === DEFAULT_SHELF.length && shelf.every((id, i) => id === DEFAULT_SHELF[i])
  return (
    <Dialog
      title="Chart Themes"
      label="all chart themes"
      onClose={onSave}
      className="thm-dialog"
      actions={!same && (
        <ResetButton label="Panel back to the presets" tipFor={tipFor} onClick={() => onShelf?.([...DEFAULT_SHELF])} />
      )}
    >
      <div className="thm-body">
        <div className="thm-grid">
          {THEMES.map((t) => {
            const on = kept.has(t.id)
            return (
              <ThemeTile
                key={t.id}
                theme={t}
                on={current === t.id}
                onClick={() => onPick(t)}
                corner={{
                  icon: on ? 'check' : 'plus',
                  label: `Keep ${t.name} on the panel`,
                  pressed: on,
                  onClick: () => toggle(t.id),
                  tip: tipFor(on ? 'On the panel, press to take it off' : 'Add to the panel'),
                }}
              />
            )
          })}
        </div>
      </div>
      <div className="dlg-actions">
        <button type="button" className="dlg-btn" onClick={onCancel}>Cancel</button>
        <button type="button" className="dlg-btn dlg-primary" onClick={onSave}>Save</button>
      </div>
      <Tip tip={tip} />
    </Dialog>
  )
}

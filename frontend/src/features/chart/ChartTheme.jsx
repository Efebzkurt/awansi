import { useEffect, useRef, useState } from 'react'
import ChartColours from './ChartColours.jsx'
import Swatch from './Swatch.jsx'
import { DEFAULT_SHELF, presetOf, themeById } from './lib/theme.js'
import { activeIndicators, DEFAULT_INDICATORS } from './lib/catalogue.js'
import FloatPanel from '../../shared/ui/FloatPanel.jsx'
import IconButton from '../../shared/ui/IconButton.jsx'
import ResetButton from '../../shared/ui/ResetButton.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import Segmented from '../../shared/ui/Segmented.jsx'
import Tabs from '../../shared/ui/Tabs.jsx'
import { Glyph } from './LayoutPicker.jsx'
import ThemeLibrary from './ThemeLibrary.jsx'
import ThemeTile from './ThemeTile.jsx'

// A preset carries its panel and gridline shades too, and those are not the
// user's to set, only the five colours offered here travel back up.
const paletteOf = (t) => ({
  up: t.up, down: t.down, bg: t.bg, upBorder: t.upBorder, downBorder: t.downBorder,
})
const KEYS = ['up', 'down', 'bg', 'upBorder', 'downBorder']
const samePalette = (a, b) => !!a && !!b && KEYS.every((k) => String(a[k]).toLowerCase() === String(b[k]).toLowerCase())

// How many of your own a reader can keep.
export const MAX_CUSTOMS = 6

/**
 * The chart's theme, from a button on the chart widget's tab.
 *
 * Every colour on the chart, in two tabs. Chart is the candles and the ground
 * they sit on. Indicators & Levels is what is drawn on top: the indicators on
 * the chart, and through the lines and tags dialog, a target, a stop, an
 * order, the crosshair. The second tab was the rail's own colour panel, which
 * set the chart last pressed and said nowhere which one that was; here it
 * shares the picker below, so it sets the chart it says it does.
 *
 * Which chart it sets is chosen at its head: the window's layout drawn once per
 * chart with that chart's cell filled, and once with every cell filled for all
 * of them. It opens on the chart last pressed. Nothing on screen marks that
 * chart any more, so while the panel is open the charts it is setting are
 * outlined, see onTarget. With every chart picked, an indicator's colour goes
 * to each chart that has that indicator on.
 *
 * The palette, marks included, is a draft until Save: the charts show it while
 * the panel is open, see onPreview. The indicators are set as they are picked,
 * the way the rail's panel set them, and Cancel puts them back.
 *
 * Beside full screen rather than on the rail, because it is about the chart as
 * a whole, the way full screen is.
 */
export default function ChartTheme({
  // How many charts there are, which one was pressed last, and each one's
  // colours by slot, its own colours to go back to, and the way to set them.
  count = 1, activeSlot = 0, coloursFor, onColoursAt,
  // Each chart's indicators by slot, one indicator patched on one chart, and
  // a chart's whole set put back, which is what Cancel does.
  indicatorsFor = () => null, onIndicatorAt, onIndicatorsAt,
  // Your own themes, saved: up to MAX_CUSTOMS palettes, and the way to keep
  // a changed list. Kept on Save with the charts' colours.
  customs = [], onCustoms,
  // The built-in themes the panel offers as tiles, by id, and the way to keep
  // a changed list. Kept on Save with the rest. Browse themes adds to it, the cross
  // on a tile takes one off.
  shelf = DEFAULT_SHELF, onShelf,
  // The layout the charts are in, drawn as the chart picker.
  layout = null,
  // Told the draft, by slot, while there is one, so the charts can show it;
  // null when it is applied or thrown away.
  onPreview,
  // Told which slots the panel is setting while it is open, and null when it
  // closes, so the grid can outline them.
  onTarget,
  canTheme = true, onLocked, tipFor,
  // Told once Save has kept the draft, so the terminal can say so: the charts
  // already look the way they did a moment ago, and nothing else on screen
  // changes to show it went.
  onSaved,
  // Where the panel opens, and what the button wears. Under a widget's tab
  // by default; the phone puts it in the chart's strip instead.
  side = 'below', btnClass = 'wf-btn',
}) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef(null)
  const [tip, swatchTip] = useTips()

  // Which chart is being set: a slot, or 'all'. Opened on the one pressed last.
  const [target, setTarget] = useState(activeSlot)
  // Which tab is showing, kept between openings.
  const [tab, setTab] = useState('chart')
  // What has been changed and not applied, a whole palette per slot.
  const [draft, setDraft] = useState({})
  // Every chart's indicators as they were when the panel opened, or last
  // saved, for Cancel to put back. Null while the panel is shut.
  const [indBefore, setIndBefore] = useState(null)
  // The lines and tags dialog, over the panel.
  const [marks, setMarks] = useState(false)
  // The custom themes as they will be kept, once one is added or edited.
  const [draftCustoms, setDraftCustoms] = useState(null)
  // The panel's built-in themes as they will be kept, once one is added or
  // taken off.
  const [draftShelf, setDraftShelf] = useState(null)
  // The custom theme the swatches are editing, by index, while one is picked.
  const [picked, setPicked] = useState(null)
  // Every theme, in a dialog over the panel, while Browse themes is open.
  const [library, setLibrary] = useState(false)
  // Closing keeps what was picked, however the panel is closed: Save, a press
  // outside it, its button, Escape. Only Cancel throws the draft away. A press
  // on the chart to look at a theme just picked is not a way of saying no.
  const close = () => {
    if (dirty) apply()
    setOpen(false); setPicked(null); setLibrary(false); setMarks(false); setIndBefore(null)
  }
  // Everything since the last Save, gone, and the panel with it. The charts go
  // back to what they were, since the preview is the draft and the draft is
  // empty, and each chart whose indicators were recoloured gets its set back.
  const cancel = () => {
    setDraft({}); setDraftCustoms(null); setDraftShelf(null)
    for (const s of indChanged()) onIndicatorsAt?.(s, indBefore[s])
    setOpen(false); setPicked(null); setLibrary(false); setMarks(false); setIndBefore(null)
  }
  // What Browse themes opened over, so its Cancel can put it back: the picks and
  // the shelf as they were in the panel, saved or not.
  const before = useRef(null)
  const openLibrary = () => {
    before.current = { draft, draftShelf, picked }
    setLibrary(true)
  }
  const cancelLibrary = () => {
    const b = before.current
    if (b) { setDraft(b.draft); setDraftShelf(b.draftShelf); setPicked(b.picked) }
    setLibrary(false)
  }
  // Save, a press outside, the cross and Escape all keep what Browse themes did,
  // and the panel stays open under it.
  const saveLibrary = () => {
    if (dirty) apply()
    setLibrary(false)
  }
  const toggle = () => {
    if (!canTheme) { onLocked?.(); return }
    if (open) { close(); return }
    setTarget(activeSlot)
    setIndBefore(indNow())
    setOpen(true)
  }
  // Every chart's indicators as they are, by slot. The chart pressed last as
  // well, which the phone's one chart may be without being slot 0.
  const indNow = () => {
    const all = new Set([...Array.from({ length: count }, (_, s) => s), activeSlot])
    return Object.fromEntries([...all].map((s) => [s, indicatorsFor(s)]))
  }
  // The charts whose indicators have changed since the panel opened or saved.
  const indChanged = () => (indBefore
    ? Object.keys(indBefore).map(Number)
      .filter((s) => JSON.stringify(indicatorsFor(s)) !== JSON.stringify(indBefore[s]))
    : [])
  const many = count > 1
  const aim = !many ? activeSlot : target === 'all' ? 'all' : Math.min(target, count - 1)
  const slots = aim === 'all' ? Array.from({ length: count }, (_, i) => i) : [aim]
  const shown = aim === 'all' ? activeSlot : aim
  const colours = draft[shown] || coloursFor(shown)
  const mine = draftCustoms || customs
  const kept = draftShelf || shelf
  const tiles = kept.map(themeById).filter(Boolean)
  const setCharts = (patch) => setDraft((cur) => {
    const next = { ...cur }
    for (const s of slots) next[s] = { ...(cur[s] || coloursFor(s)), ...patch }
    return next
  })
  // A swatch changes the chart, and the custom theme being edited with it.
  const onColours = (patch) => {
    setCharts(patch)
    if (picked != null && mine[picked]) {
      setDraftCustoms(mine.map((c, i) => (i === picked ? { ...c, ...patch } : c)))
    }
  }
  const pickPreset = (t) => { setPicked(null); setCharts(paletteOf(t)) }
  const pickCustom = (i) => { setPicked(i); setCharts(mine[i]) }
  // A new one starts as what the panel is showing, and is what the swatches
  // edit from then on.
  const addCustom = () => {
    if (mine.length >= MAX_CUSTOMS) return
    const pal = paletteOf(colours)
    setDraftCustoms([...mine, pal])
    setPicked(mine.length)
    setCharts(pal)
  }
  // Off the panel. The chart keeps the theme if it is in it; Browse themes then
  // names it, the way it names any theme not on the panel.
  const unshelve = (id) => setDraftShelf(kept.filter((x) => x !== id))
  // Your own, gone. The one being edited is let go, and the index of one made
  // after it moves down with the list.
  const deleteCustom = (i) => {
    setDraftCustoms(mine.filter((_, j) => j !== i))
    setPicked((p) => (p == null || p < i ? p : p === i ? null : p - 1))
  }
  // The indicators on the charts being set, each row once. With every chart
  // picked, the chart pressed last leads, so its labels and colours are the
  // ones shown, and an indicator only the others have follows.
  const indRows = (() => {
    const order = aim === 'all' ? [shown, ...slots.filter((s) => s !== shown)] : slots
    const seen = new Map()
    for (const s of order) {
      for (const x of activeIndicators(indicatorsFor(s))) {
        const id = `${x.key}.${x.field || 'colour'}`
        if (!seen.has(id)) seen.set(id, { ...x, id })
      }
    }
    return [...seen.values()]
  })()
  // One colour, on every chart being set that has the indicator on.
  const setIndColour = (x, v) => {
    for (const s of slots) {
      if (indicatorsFor(s)?.[x.key]?.on) onIndicatorAt?.(s, x.key, { [x.field || 'colour']: v })
    }
  }
  // Every indicator colour back to the catalogue's, on the charts being set.
  // The switches and the periods are left alone: what is on the chart is a
  // different question from what colour it is.
  const resetIndColours = () => {
    for (const s of slots) {
      const set = indicatorsFor(s)
      if (!set) continue
      for (const [key, def] of Object.entries(DEFAULT_INDICATORS)) {
        if (!set[key]) continue
        const patch = {}
        if (def.colour) patch.colour = def.colour
        if (def.colourLow) patch.colourLow = def.colourLow
        onIndicatorAt?.(s, key, patch)
      }
    }
  }
  const palDirty = Object.keys(draft).length > 0 || draftCustoms != null || draftShelf != null
  const dirty = palDirty || indChanged().length > 0
  const apply = () => {
    for (const [s, pal] of Object.entries(draft)) onColoursAt([Number(s)], pal)
    if (draftCustoms) onCustoms?.(draftCustoms)
    if (draftShelf) onShelf?.(draftShelf)
    setDraft({})
    setDraftCustoms(null)
    setDraftShelf(null)
    // Kept: a Cancel after this goes back to here, not to the opening.
    if (open) setIndBefore(indNow())
    onSaved?.()
  }

  useEffect(() => { onPreview?.(palDirty ? draft : null) }, [draft, palDirty, onPreview])
  useEffect(() => () => onPreview?.(null), [onPreview])

  const slotsKey = slots.join(',')
  useEffect(() => {
    onTarget?.(open && many ? slots : null)
    // slots is rebuilt every render; slotsKey is what it says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, many, slotsKey, onTarget])
  useEffect(() => () => onTarget?.(null), [onTarget])
  // Which tile is lit: the custom being edited, else whichever preset or
  // custom the colours are. None once a colour is moved off all of them.
  const here = presetOf(colours)?.id ?? null
  const mineLit = (i) => (picked != null ? picked === i : !here && samePalette(mine[i], colours))
  // A theme somebody else made, a preset or one from Browse themes, is copied from
  // rather than changed: its swatches copy their colour, and the plus makes a
  // theme of your own from it to change. Colours that are no theme at all were
  // set by hand before themes could be kept, and stay changeable.
  const locked = picked == null && here != null
  // Browse themes is lit while the theme showing is one the panel does not offer.
  const inLibrary = picked == null && here != null && !kept.includes(here)

  return (
    <>
      {/* The anchor is a wrapper because IconButton does not pass a ref on. */}
      <span className="chart-theme" ref={btnRef}>
      <IconButton
        className={btnClass}
        toggle
        on={open}
        onClick={toggle}
        label="Chart theme"
        tip="Chart theme"
        tipFor={tipFor || swatchTip}
        icon={<Icon id="palette" size={btnClass === 'wf-btn' ? 14 : undefined} />}
      />
      </span>
      {open && (
        <FloatPanel
          anchorRef={btnRef}
          side={side}
          className="cp-theme"
          label="chart theme"
          /* Not while the dialog is over it: a press in the dialog is outside
             the panel, and Escape there closes the dialog alone. */
          onClose={library || marks ? undefined : close}
        >
          {/* The heading, and on the indicators' tab the way back at its right
              end: every indicator colour as it arrived. Only with indicators
              on, there is nothing else there for it to reset. The Chart tab
              has none: the shipped theme is its preset, Classic. */}
          <div className="cp-head cp-head-row">
            <span>Chart Theme</span>
            {tab === 'marks' && indRows.length > 0 && (
              <ResetButton label="Reset to defaults" tipFor={swatchTip} onClick={resetIndColours} />
            )}
          </div>
          {/* Numbered in reading order, left to right and top down, the way
              the layout lays them out; the outline says which is which. */}
          {many && (
            <Segmented
              className="cp-target"
              label="Which chart"
              value={aim}
              onChange={setTarget}
              options={[
                ...Array.from({ length: count }, (_, i) => ({
                  id: i,
                  name: `Chart ${i + 1}`,
                  label: layout ? <Glyph layout={layout} size={18} outline filled={[i]} /> : `${i + 1}`,
                })),
                {
                  id: 'all',
                  name: 'All charts',
                  label: layout
                    ? <Glyph layout={layout} size={18} outline filled={slots.length ? Array.from({ length: count }, (_, i) => i) : []} />
                    : 'All',
                },
              ]}
            />
          )}
          {/* Under the picker, so both tabs set the charts it says. */}
          <Tabs
            className="cp-tabs"
            label="Which colours"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'chart', label: 'Chart' },
              { id: 'marks', label: 'Indicators & Levels' },
            ]}
          />
          {tab === 'chart' && (<>
          {/* The whole palettes first, the dials under them. Most of the time
              the answer is one of these, and picking one is less work than
              arriving at it a colour at a time. */}
          <div className="cp-presets">
            {/* The reader's own choice of the built-in themes, the presets
                until they change it. The cross takes one off; Browse themes puts
                it back. */}
            {tiles.map((t) => (
              <ThemeTile
                key={t.id}
                theme={t}
                on={picked == null && here === t.id}
                onClick={() => pickPreset(t)}
                corner={{
                  icon: 'close',
                  label: `Remove ${t.name}`,
                  onClick: () => unshelve(t.id),
                  tip: swatchTip('Remove from the panel'),
                }}
              />
            ))}
            {/* Yours, after the built-in ones, numbered in the order they
                were made. Picking one makes it what the swatches below edit;
                the cross deletes it. */}
            {mine.map((c, i) => (
              <ThemeTile
                key={`custom-${i}`}
                theme={c}
                name={`Custom ${i + 1}`}
                on={mineLit(i)}
                onClick={() => pickCustom(i)}
                corner={{
                  icon: 'close',
                  label: `Delete Custom ${i + 1}`,
                  onClick: () => deleteCustom(i),
                  tip: swatchTip('Delete this theme'),
                }}
              />
            ))}
            {/* A new one, from what is showing, while there is room. The word
              under the plus says it makes your own, so a press looking for
              more themes goes to Browse themes instead. A tip alone never
              reached a phone. */}
            {mine.length < MAX_CUSTOMS && (
              <button
                className="thm-card cp-new"
                onClick={addCustom}
                aria-label="New custom theme"
                {...swatchTip('Create a custom theme')}
              >
                <Icon id="plus" size={16} />
                <span>Custom</span>
              </button>
            )}
          </div>
          {/* The rest of the themes, beyond the few above, under them. While
              one of those is showing it is named here, so the panel still
              says which theme the chart is in. */}
          <button
            type="button"
            className={`cp-more cp-all${inLibrary ? ' on' : ''}`}
            onClick={openLibrary}
            aria-label="Browse themes"
            aria-pressed={inLibrary}
          >
            Browse themes
            {inLibrary && <span className="cp-all-name">{presetOf(colours).name}</span>}
          </button>
          {/* Three colours and two outlines, and everything else on the chart
              follows from them: the muted shades a finished trade is drawn in,
              the panel and gridline greys, and the green and red the measure
              tool reads a move in. */}
          <Swatch
            tip={swatchTip}
            locked={locked}
            label="Up"
            hint="Rising candles, and anything measuring a move up"
            value={colours.up}
            onChange={(v) => onColours({ up: v })}
          />
          <Swatch
            tip={swatchTip}
            locked={locked}
            label="Up Border"
            hint="The outline on a rising candle"
            value={colours.upBorder}
            onChange={(v) => onColours({ upBorder: v })}
          />
          <Swatch
            tip={swatchTip}
            locked={locked}
            label="Down"
            hint="Falling candles, and anything measuring a move down"
            value={colours.down}
            onChange={(v) => onColours({ down: v })}
          />
          <Swatch
            tip={swatchTip}
            locked={locked}
            label="Down Border"
            hint="The outline on a falling candle"
            value={colours.downBorder}
            onChange={(v) => onColours({ downBorder: v })}
          />
          <Swatch
            tip={swatchTip}
            locked={locked}
            label="Background"
            hint="The ground, and the panel shades lifted off it"
            value={colours.bg}
            alpha={false}
            onChange={(v) => onColours({ bg: v })}
          />
          </>)}
          {tab === 'marks' && (<>
            {/* Whatever is on the charts being set, in the order it is drawn.
                The section is absent rather than empty when nothing is on: a
                heading over no rows reads as something failing to load. */}
            {indRows.length > 0 ? (
              <>
                <div className="sub-head cp-first">Indicators</div>
                {indRows.map((x) => (
                  <Swatch
                    key={x.id}
                    tip={swatchTip}
                    label={x.label}
                    hint={`The ${x.label} line`}
                    value={x.colour}
                    onChange={(v) => setIndColour(x, v)}
                  />
                ))}
              </>
            ) : (
              <div className="cp-note dim">
                {slots.length > 1 ? 'No indicators on these charts.' : 'No indicators on this chart.'}
              </div>
            )}
            {/* Every other colour on the chart, the marks drawn on top of it:
                a longer list and a different question, so the shape a longer
                question gets here, a dialog in the middle of the window. Part
                of the palette, so a draft until Save like the candles. */}
            <button
              type="button"
              className="cp-more"
              onClick={() => setMarks(true)}
              {...swatchTip('Take profit, stop loss, orders, crosshair and drawings')}
            >
              Lines &amp; Tags
            </button>
          </>)}
          {/* Save keeps the change with the panel open; closing it, by its
              button, a press outside it or Escape, keeps it too. Cancel, on
              the left, is the one way out that does not. The way back to the
              shipped theme is its preset, Classic, at the top. */}
          <div className="dlg-actions cp-actions">
            <button type="button" className="dlg-btn" onClick={cancel}>Cancel</button>
            <button type="button" className="dlg-btn dlg-primary" onClick={apply} disabled={!dirty}>Save</button>
          </div>
          <Tip tip={tip} />
        </FloatPanel>
      )}
      {open && library && (
        <ThemeLibrary
          current={picked == null ? here : null}
          shelf={kept}
          onPick={pickPreset}
          onShelf={setDraftShelf}
          onSave={saveLibrary}
          onCancel={cancelLibrary}
        />
      )}
      {/* The marks are the palette's, so they go into the draft with the
          candles: shown on the charts as they are picked, kept on Save. The
          dialog's own Cancel puts back what they were when it opened. */}
      {open && marks && (
        <ChartColours
          colours={colours}
          onColours={setCharts}
          onClose={() => setMarks(false)}
        />
      )}
    </>
  )
}

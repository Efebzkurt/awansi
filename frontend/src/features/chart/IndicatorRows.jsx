import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useClickOutside, useEscape } from '../../shared/lib/dismiss.js'
import { belowOrAbove, fit } from '../../shared/lib/place.js'
import { Icon } from '../../shared/ui/Icons.jsx'
import Picker from '../../shared/ui/Picker.jsx'
import { MA_KINDS } from './lib/indicators.js'
import { describe, DEFAULT_INDICATORS } from './lib/catalogue.js'
import { DEFAULT_BANDS, BAND_WIDTH, bandStyle } from './lib/vwap.js'
import { T } from './lib/theme.js'
import Swatch from './Swatch.jsx'
import Thickness from './Thickness.jsx'
import TextField from '../../shared/ui/TextField.jsx'
import { CheckMark } from '../../shared/ui/Checkbox.jsx'
import ResetButton from '../../shared/ui/ResetButton.jsx'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'

// The rows written before the nums table: a period, and Bollinger's multiplier.
function defaultNums(v) {
  const out = []
  if (v.period != null) out.push({ field: 'period', min: 2, max: 400, title: 'Period' })
  if (v.mult != null) {
    out.push({ field: 'mult', min: 0.5, max: 5, step: 0.5, title: 'Standard Deviations' })
  }
  return out
}

// What each colour an indicator carries is called in its gear. Most draw one
// line, and it is the Line. The ones that draw two or three things name them,
// the same names the theme panel gives the same fields.
const COLOUR_NAMES = { colour: 'Line', colourLow: 'Low', colourBase: 'Base', colourLag: 'Lagging' }
const COLOUR_NAMES_BY_KEY = {
  pdhl: { colour: 'High' },
  pwhl: { colour: 'High' },
  pmhl: { colour: 'High' },
  piv: { colour: 'Pivot and Resistance', colourLow: 'Support' },
  ichi: { colour: 'Conversion' },
}

/**
 * The colours an indicator's gear offers, in the order they are drawn in.
 *
 * Read off the colours it shipped with, so an indicator added to the catalogue
 * with a colour gets a swatch without being listed here. Volume has none: its
 * bars are the candles' own two colours, and a swatch there would set nothing.
 * The VWAPs have their own, with their bands, see VwapStyle.
 *
 * @returns {{field: string, label: string, fallback: string}[]}
 */
export function colourRows(key) {
  if (key === 'vol' || key === 'vwap' || key === 'avwap') return []
  const d = DEFAULT_INDICATORS[key]
  if (!d) return []
  return Object.keys(COLOUR_NAMES)
    .filter((field) => typeof d[field] === 'string')
    .map((field) => ({
      field,
      label: COLOUR_NAMES_BY_KEY[key]?.[field] || COLOUR_NAMES[field],
      fallback: d[field],
    }))
}

// The swatches for one indicator, inside its gear.
function Colours({ indKey, value, set, tipFor }) {
  const tip = (h) => tipFor?.(h) || {}
  return colourRows(indKey).map((r) => (
    <Swatch
      key={r.field}
      tip={tip}
      label={r.label}
      hint="The colour it is drawn in"
      value={value[r.field] || r.fallback}
      onChange={(x) => set({ [r.field]: x })}
    />
  ))
}

/**
 * The star that puts a row in the Favourites section.
 *
 * Its own button, outside the one that switches the indicator on, because they
 * are different answers: "draw this" and "I reach for this often" are not the
 * same decision and a single target meaning both would be a coin toss on every
 * click. Same reason the watchlist keeps its remove control off its row button.
 *
 * On the left, where it is in the same column down the whole list, so the stars
 * that are filled read as a group at a glance rather than having to be found at
 * the end of names of different lengths.
 */
function FavStar({ on, onFav, name, tipFor }) {
  return (
    <button
      className={`ind-fav ${on ? 'on' : ''}`}
      onClick={onFav}
      aria-pressed={on}
      aria-label={on ? `remove ${name} from favourites` : `add ${name} to favourites`}
      {...(tipFor?.(on ? 'Remove from favourites' : 'Add to favourites') || {})}
    >
      <Icon id={on ? 'starOn' : 'star'} size={14} />
    </button>
  )
}

/**
 * One indicator with several slots: the three moving averages.
 *
 * The name is said once, and under it one line per slot, a
 * checkbox, what kind of average it is, and over how many bars. Three lines that
 * look like three lines rather than three entries that look like three
 * indicators.
 */
// What each of the three averages is set by: its period, and which average.
const MA_PERIOD = { field: 'period', title: 'Period', min: 2, max: 400 }
const MA_CHOICE = {
  field: 'kind',
  title: 'Average',
  options: Object.keys(MA_KINDS).map((k) => ({ value: k, label: k })),
}

export function GroupEntry({ c, value, set, tipFor, fav, onFav }) {
  const any = c.group.some((k) => value[k]?.on)
  return (
    // `on` marks a row with something drawn on the chart, which is what turns
    // its name from dim to bright. The class had gone missing from both row
    // components, the trailing space in the template is where it used to be,
    // so the stylesheet's rule for it matched nothing and every indicator in the
    // list read as off, including the ones on screen at that moment.
    // One row, like every other one in the list. Three averages are three
    // boxes at the left of it rather than three rows under a heading: they are
    // one entry in the catalogue, the same indicator three times, and a
    // row that unfolded into four made the one thing on this list that reads
    // differently from everything above and below it.
    //
    // Their settings share the gear at the end, one section per slot, for the
    // same reason: three gears on one line is three targets for a row whose
    // question is "which of these three are drawn".
    <div className={`ind-entry ind-group ${any ? 'on' : ''}`}>
      <FavStar on={fav} onFav={onFav} name={c.name} tipFor={tipFor} />

      <div className="ind-slots">
        {c.group.map((key, i) => {
          const v = value[key] || {}
          return (
            <button
              key={key}
              className="ind-tick ind-slot-tick"
              onClick={() => set(key, { on: !v.on })}
              aria-pressed={!!v.on}
              aria-label={`${c.name} ${i + 1}`}
              {...(tipFor?.(`${describe(v) || c.name} ${i + 1}`) || {})}
            >
              <CheckMark on={v.on} />
            </button>
          )
        })}
      </div>

      <span className="ind-text">
        <span className="ind-name">{c.name}</span>
      </span>

      <div className="ind-args">
        <Args
          label={c.name}
          slots={c.group.map((key, i) => ({
            key,
            title: `${i + 1}`,
            value: value[key] || {},
            set: (patch) => set(key, patch),
            reset: () => set(key, shippedArgs(key, true)),
          }))}
          fields={[MA_PERIOD, widthOf('ma1')]}
          choices={[MA_CHOICE]}
          extra={(slot) => <Colours indKey={slot.key} value={slot.value} set={slot.set} tipFor={tipFor} />}
          tipFor={tipFor}
        />
      </div>
    </div>
  )
}

export function Entry({ c, v, set, tipFor, fav, onFav }) {
  const panel = panelFor(c, c.key, v, set, tipFor)
  return (
    <div className={`ind-entry ${v.on ? 'on' : ''}`}>
      <FavStar on={fav} onFav={onFav} name={c.name} tipFor={tipFor} />
      {/* The name is inside the button rather than beside it, so the
          whole row up to the arguments turns the indicator on. The 17px box was the
          only target before, which is a small thing to hit for the only question this
          dialog is really asking, and the row already lights on hover, which had
          been promising a click that most of it did not accept. The arguments stay
          outside: a click on the period is a click on the period. */}
      <button
        className="ind-tick"
        onClick={() => set({ on: !v.on })}
        aria-pressed={v.on}
      >
        {/* A plain tick, not the line's colour. This dialog answers "is it drawn"; the
            colour panel answers "what colour is it", and a checkbox that changed hue
            per row made the list read as six unrelated controls rather than six of the
            same one. */}
        <CheckMark on={v.on} />
        {/* Spans rather than divs, blocked in CSS: a button may only contain phrasing
            content, and a div in here is invalid markup the browser then reflows in
            its own way. */}
        {/* The name and nothing under it. A line of prose per row turned a list
            of forty-two into a page to read, and the name is what anybody is
            looking for, the search box takes the words the blurb used to
            carry, so "wilder" still finds the RSI. */}
        <span className="ind-text">
          <span className="ind-name">{c.name}</span>
        </span>
      </button>

      <div className="ind-args">
        {panel && <Args {...panel} tipFor={tipFor} />}
      </div>
    </div>
  )
}

/**
 * How thick a line is, as weights from `base`, the thickness it is drawn at by
 * default, with a hairline under it where `fine`. See Thickness.jsx, and
 * `width` in DEFAULT_INDICATORS.
 */
export const widthField = (base, fine = false) => ({ field: 'width', title: 'Thickness', weights: base, fine })

// One indicator's thickness field, from the default its line ships with.
const widthOf = (key) => widthField(DEFAULT_INDICATORS[key]?.width ?? 1.5)

/**
 * What one indicator's settings panel holds, for SettingsPanel, or null for an
 * indicator with nothing to set.
 *
 * Shared by the gear on its row and by a double click on its line, so the two
 * cannot drift apart. `key` is the indicator's own, which for the moving
 * averages is one of the three slots their row stands for.
 */
export function panelFor(c, key, v, set, tipFor) {
  const reset = () => set(shippedArgs(key, true))
  const width = v.width != null ? [widthOf(key)] : []
  // Both VWAPs: the line's colour and, per band, whether it is drawn and in
  // what. The bands are switched here and only here: a switch for all three on
  // the row beside three boxes for each of them was two answers to one
  // question, and they could disagree.
  if (key === 'vwap' || key === 'avwap') {
    return {
      label: c.name, fields: width, value: v, set, reset,
      children: (
        <VwapStyle
          v={v} set={set} line={key === 'vwap' ? T.vwap : T.draw} tipFor={tipFor} tag={key === 'avwap'}
        />
      ),
    }
  }
  // One of the three averages, on its own: what its section in the row's gear
  // holds.
  if (c.group) {
    return {
      label: `${c.name} ${c.group.indexOf(key) + 1}`,
      fields: [MA_PERIOD, ...width], choices: [MA_CHOICE], value: v, set, reset,
      extra: () => <Colours indKey={key} value={v} set={set} tipFor={tipFor} />,
    }
  }
  const fields = [...(c.nums || defaultNums(v)), ...width]
  const colours = colourRows(key).length > 0
  if (!c.choices && !fields.length && !colours) return null
  return {
    label: c.name, fields, choices: c.choices, value: v, set, reset,
    extra: colours ? () => <Colours indKey={key} value={v} set={set} tipFor={tipFor} /> : null,
  }
}

// The arguments an indicator shipped with.
//
// `on` is deliberately not among them: the switch is not a setting. The
// colours are, when `colours` is set, which every gear now asks for, since
// every gear now shows them. A reset puts back what is on the panel it sits
// under, and on the VWAPs that includes the bands, which are switched there too.
//
// The theme panel on the rail sets the same colours, and its own reset puts
// back only those.
function shippedArgs(key, colours = false) {
  const d = DEFAULT_INDICATORS[key]
  if (!d) return null
  const out = {}
  for (const [k, val] of Object.entries(d)) {
    if (k === 'on') continue
    if (!colours && (k === 'colour' || k === 'colourLow' || k === 'bandColours')) continue
    out[k] = val
  }
  // A colour the defaults leave unset, the anchored VWAP's line, is cleared
  // rather than left as it was.
  if (colours && !('colour' in d)) out.colour = undefined
  return out
}

/**
 * A switch with its name beside it, the box the indicator list uses. The
 * whole row presses it, not only the box.
 */
export function Check({ label, on, onChange, tip }) {
  return (
    <button
      className="ind-tick ind-set-check"
      onClick={() => onChange(!on)}
      aria-pressed={on}
      {...(tip?.(label) || {})}
    >
      <CheckMark on={on} />
      <span>{label}</span>
    </button>
  )
}

/**
 * A VWAP's colours and bands, inside its gear.
 *
 * The line, then one row per band: a box for whether it is drawn and the
 * colour it is drawn in, on the grid the theme panel opens, so a colour picked
 * here is one picked from the same dozen that work on this ground.
 *
 * `tag` is for the anchored VWAP, whose reading at the live bar goes on the
 * price scale and can be switched off; the session VWAP's is a pill of its own.
 */
function VwapStyle({ v, set, line, tipFor, tag = false }) {
  const tip = (h) => tipFor?.(h) || {}
  const shown = DEFAULT_BANDS.map((_, b) => bandStyle(v, b).on)
  const colours = DEFAULT_BANDS.map((_, b) => bandStyle(v, b, T.band[b % T.band.length]).colour)
  return (
    <>
      <div className="ind-set-group">
        <Swatch
          tip={tip}
          label="Line"
          hint="The VWAP itself"
          value={v.colour || line}
          onChange={(x) => set({ colour: x })}
        />
        {tag && (
          <Check
            label="Price on scale"
            on={v.priceTag !== false}
            onChange={(on) => set({ priceTag: on })}
            tip={tip}
          />
        )}
      </div>
      <div className="ind-set-group">
        <div className="ind-set-head">Bands</div>
        {DEFAULT_BANDS.map((k, b) => (
          <div className="ind-set-band" key={k}>
            <button
              className="ind-tick"
              onClick={() => set({ bandsShown: shown.map((s, j) => (j === b ? !s : s)) })}
              aria-pressed={shown[b]}
              aria-label={`band ${k}`}
              {...tip(`Draw the ${k} standard deviation band`)}
            >
              <CheckMark on={shown[b]} />
            </button>
            <Swatch
              tip={tip}
              label={`Band ${k}`}
              hint={`${k} standard deviation either side`}
              value={colours[b]}
              onChange={(x) => set({ bandColours: colours.map((c, j) => (j === b ? x : c)) })}
            />
          </div>
        ))}
        {/* One thickness for all three, under them rather than beside each: a
            band is told from its neighbours by colour, and three weights to
            set would be three answers to how loud the bands should be. */}
        <Thickness
          label="Band thickness"
          value={bandStyle(v, 0).width}
          base={BAND_WIDTH}
          onChange={(x) => set({ bandWidth: x })}
          tipFor={tipFor}
        />
      </div>
    </>
  )
}

/**
 * The numbers behind a gear, rather than beside the name.
 *
 * A row of this list answers one question, is it drawn, and the arguments
 * were answering a second one in the same line, in fields narrow enough that
 * "21" and "50" read as part of the name. They are the same controls; what
 * changed is that reading the list and setting one up are two things now.
 *
 * The VWAPs' bands are the exception, switched in the gear one at a time next
 * to their colours, see VwapStyle.
 *
 * Placed fixed from the button's own rect, for the reason the colour grid is:
 * the dialog scrolls, and a panel placed inside a scroller is clipped by it.
 */
function Args({ label, tipFor, ...panel }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const btnRef = useRef(null)

  useClickOutside(ref, () => setOpen(false), open)
  useEscape(() => setOpen(false), open)

  return (
    <div className="ind-set" ref={ref}>
      <button
        ref={btnRef}
        className={`ind-gear ${open ? 'on' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`${label} settings`}
        {...(tipFor?.('Settings') || {})}
      >
        <Icon id="gear" size={14} />
      </button>

      {open && (
        <SettingsPanel
          {...panel}
          label={label}
          tipFor={tipFor}
          anchor={() => btnRef.current?.getBoundingClientRect()}
        />
      )}
    </div>
  )
}

/**
 * The settings for one indicator, or one drawing: what a gear opens, and what a
 * double click on the chart opens beside the pointer. One panel for both, so
 * the same line is set up the same way wherever it was reached from.
 *
 * `anchor` returns the rect it hangs from, the gear's. Without one it sits where
 * its parent puts it, which on the chart is the middle of a dimmed window; see
 * LineSettings. `onClose`, when given, makes it close itself on a click outside
 * it and on Escape; under a gear, the gear's own wrapper does that.
 */
export function SettingsPanel({
  label, fields, choices, value, set, reset, slots, lead, extra, tipFor, children, anchor, onClose, footer,
}) {
  // One indicator, or one entry standing for three of them. The panel is the
  // same either way; a grouped one just repeats its body under a number.
  //
  // `extra` is whatever else a section holds, the colours, handed each
  // section so the three averages each get their own.
  const groups = slots || [{ key: 'one', title: '', value, set, reset }]
  const resetAll = () => { for (const g of groups) g.reset() }
  // Its own tips when it is not handed the opener's, as the double click's
  // centred panel is not: an icon with no words on hover is a guess.
  const [ownTip, ownTipFor] = useTips()
  const tips = tipFor || ownTipFor
  const menuRef = useRef(null)
  const [at, setAt] = useState(null)

  useClickOutside(menuRef, () => onClose?.(), !!onClose)
  useEscape(() => onClose?.(), !!onClose)

  // Placed after it has been drawn, because where it goes depends on how tall
  // it came out: one indicator's panel is three rows and the moving averages'
  // is three of those. A guessed height is what put the grouped one off the
  // bottom of the screen.
  //
  // Below the anchor if it fits, above it if it does not, and pinned inside the
  // window if it fits neither, with a max-height in the stylesheet as the
  // last resort, so a panel taller than the screen scrolls rather than being
  // cut off.
  useLayoutEffect(() => {
    if (!anchor) return
    const r = anchor()
    if (!r || !menuRef.current) { setAt(null); return }
    const box = menuRef.current.getBoundingClientRect()
    const w = box.width || 208
    setAt({
      left: fit(r.right - w, w, window.innerWidth),
      top: belowOrAbove(r.top, r.bottom, box.height, window.innerHeight),
    })
    // Not on `anchor`, which is a new function every render. The panel is
    // placed when it opens; one opened somewhere else is a new panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups.length, fields.length])

  return (
        <div
          className={`ind-set-menu pop-surface pop-raised ${anchor ? '' : 'ind-set-centred'}`}
          ref={menuRef}
          role="dialog"
          aria-label={`${label} settings`}
          style={!anchor ? undefined
            : at ? { left: `${at.left}px`, top: `${at.top}px` } : { visibility: 'hidden' }}
        >
          {/* Centred, the panel has a head: its name, and the way back to the
              defaults as an icon at its right end, where every other panel
              keeps it. Hung off a gear it has neither, see below. */}
          {!anchor && (
            <div className="ind-set-title">
              {label}
              <ResetButton label="Reset to defaults" tipFor={tips} onClick={resetAll} />
            </div>
          )}
          {/* A panel with nothing to type or pick, the VWAPs', has only what
              it was handed, and an empty section would still draw its rule. */}
          {(fields.length > 0 || choices?.length > 0 || extra || lead) && groups.map((s) => (
            <div className="ind-set-group" key={s.key}>
              {s.title && <div className="ind-set-head">{s.title}</div>}
              {/* What comes before the fields: a drawing's colour, the first
                  thing anybody opening its settings is there to change. */}
              {lead?.(s)}
              {/* A setting that is one of a list rather than a number: the kind
                  of a moving average, the period a set of pivots is read from. */}
              {(choices || []).map((ch) => (
                <label className="ind-set-row" key={ch.field}>
                  <span>{ch.title}</span>
                  <Picker
                    className="field ind-kind"
                    variant="mid"
                    value={s.value[ch.field]}
                    onChange={(x) => s.set({ [ch.field]: x })}
                    label={ch.title}
                    options={ch.options}
                    tipFor={tipFor}
                  />
                </label>
              ))}
              {fields.map((f) => (f.weights ? (
                // A row of its own, laid out like the colour rows under it.
                <Thickness
                  key={f.field}
                  label={fieldLabel(f)}
                  value={s.value[f.field]}
                  base={f.weights}
                  fine={!!f.fine}
                  onChange={(x) => s.set({ [f.field]: x })}
                  tipFor={tipFor}
                />
              ) : (
                <label className="ind-set-row" key={f.field}>
                  <span>{fieldLabel(f)}</span>
                  <Num
                    value={s.value[f.field]}
                    min={f.min}
                    max={f.max}
                    step={f.step}
                    title={fieldLabel(f)}
                    tipFor={tipFor}
                    onSet={(x) => s.set({ [f.field]: x })}
                  />
                </label>
              )))}
              {extra?.(s)}
            </div>
          ))}
          {children}
          {/* One button for the panel, however many sections it has. Three
              averages are one entry in the list and one thing to put back, and
              three identical buttons down a panel is three readings of the same
              sentence.

              It does not close the panel: seeing what it went back to is the
              point of pressing it. A centred panel has it in its head. */}
          {anchor && (
            <button className="ind-set-reset" onClick={resetAll}>
              Reset to Defaults
            </button>
          )}
          {/* Under everything else, the way out: the chart's panel puts its
              Cancel and Save here. See LineSettings. */}
          {footer}
          {!tipFor && <Tip tip={ownTip} />}
        </div>
  )
}

// What a settings row is called, capitalised.
//
// A row carries a title where it needs a written one, "ATR period", "%K
// smoothing", and everything else falls back to the field, which is a
// lowercase identifier: period, mult, fast, slow, signal. Those were reaching
// the screen as they are spelt in the code.
//
// Capitalised here rather than by writing a title onto each of the forty rows
// that declare one, because every label in this terminal starts with a capital
// and a rule that depends on remembering is a rule the next row breaks.
const fieldLabel = (f) => {
  const s = f.title || f.field || ''
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// A number you type. Committed on blur and on Enter rather than on every keystroke:
// typing "21" over "5" passes through 2 on the way, and an indicator that recomputed
// the whole series at period 2 in between would flash a line nobody asked for.
function Num({ value, onSet, min = 1, max = 999, step = 1, title = '', tipFor }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => { setDraft(String(value)) }, [value])

  const commit = () => {
    const n = Number(draft)
    if (!isFinite(n) || n < min || n > max) { setDraft(String(value)); return }
    onSet(step < 1 ? n : Math.round(n))
  }

  return (
    <TextField
      className="ind-num"
      type="text"
      inputMode="decimal"
      value={draft}
      aria-label={title}
      {...(tipFor?.(title) || {})}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') { setDraft(String(value)); e.currentTarget.blur() }
        e.stopPropagation()
      }}
    />
  )
}

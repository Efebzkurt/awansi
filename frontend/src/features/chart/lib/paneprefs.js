// What each pane draws, and in what, remembered between sessions.
//
// Four functions that were module-level in App.jsx, above a two-and-a-half
// thousand line component. They belong out here because of what they are: every
// one of them parses localStorage, which is a string somebody else's code wrote
// and a browser may refuse to hand over at all. Each has a fallback for that,
// and until now nothing had ever exercised one.

import { DEFAULT_INDICATORS } from './catalogue.js'

// The indicator settings.
//
// They were one set for the whole window, on the argument that an EMA period is
// a way of looking at a market rather than a fact about one. That is right about
// the period and wrong about the switch: two panes are usually two questions,
// and turning RSI on under one chart turned it on under all of them, which is
// the one thing a second chart is for.
//
// So the live state is a set per pane, under its own key. The old key is left
// alone and read as a seed, so a window that never splits opens on exactly the
// settings it was left with.
export const IND_KEY = 'tb.indicators.v1'
export const IND_PANES_KEY = 'tb.indicators.panes.v1'
// The same arrangement for the colours: the old single palette is what a pane
// starts from, and this holds the ones that have been given their own.
export const PAL_PANES_KEY = 'tb.palette.panes.v1'
// The position's levels pressed off on each chart, by pill key. Kept like the
// indicators, per chart, because it is the same kind of decision: the stop
// that matters on the 1m is clutter on the daily, and it is still clutter on
// the daily when the next trade opens.
export const HIDDEN_PANES_KEY = 'tb.levels.hidden.panes.v1'
const LEVEL_KEYS = ['pos.entry', 'pos.tp', 'pos.sl']

/**
 * A stored map of hidden levels, kept to what it can mean: per slot, a list of
 * the three level keys and nothing else. Written by this build or an older
 * one, or by the account's copy of the desk, so it is read rather than trusted.
 */
export function readHiddenLevels(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  for (const [slot, keys] of Object.entries(raw)) {
    if (!Array.isArray(keys)) continue
    const kept = LEVEL_KEYS.filter((k) => keys.includes(k))
    if (kept.length) out[slot] = kept
  }
  return out
}

export function loadHiddenLevels() {
  try {
    return readHiddenLevels(JSON.parse(localStorage.getItem(HIDDEN_PANES_KEY) || '{}'))
  } catch {
    return {}
  }
}

/** A saved set over the defaults, so a setting added later arrives with a value. */
export function mergeIndicators(saved) {
  const out = { ...DEFAULT_INDICATORS }
  if (!saved || typeof saved !== 'object') return out
  for (const k of Object.keys(DEFAULT_INDICATORS)) {
    if (saved[k] && typeof saved[k] === 'object') out[k] = { ...out[k], ...saved[k] }
  }
  // The VWAP's bands had one switch before they had one box each. A chart saved
  // with that switch off opens with every box off, whatever the boxes say: while
  // both existed the switch overrode them, so off meant nothing drawn. The
  // switch is dropped, nothing reads it now.
  if (out.vwap && 'bands' in out.vwap) {
    const { bands, ...rest } = out.vwap
    out.vwap = bands === false ? { ...rest, bandsShown: [false, false, false] } : rest
  }
  return out
}

/**
 * The settings a window that has never been split opens on.
 *
 * Read once and never written: this is the key the single-set version used, and
 * it is kept as a seed so upgrading does not reset anybody's chart.
 */
export function loadIndSeed() {
  try {
    return mergeIndicators(JSON.parse(localStorage.getItem(IND_KEY) || '{}'))
  } catch {
    return DEFAULT_INDICATORS
  }
}

// Keyed by pane id, which is positional and starts again at p1 every load,
// so what comes back is the first pane's settings for the first pane, and the
// panes of a layout that is not open yet keep theirs until it is.
export function loadIndByPane() {
  try {
    const raw = JSON.parse(localStorage.getItem(IND_PANES_KEY) || '{}')
    const out = {}
    for (const [id, set] of Object.entries(raw)) out[id] = mergeIndicators(set)
    return out
  } catch {
    return {}
  }
}

export function loadPaneColours() {
  try {
    const raw = JSON.parse(localStorage.getItem(PAL_PANES_KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

/**
 * A map keyed by slot, after the chart in slot `closed` has been closed.
 *
 * Closing a chart moves every chart after it one place up, so what was set
 * on each of them has to move one place up as well. Left where it was, the
 * settings stayed with the place and the charts moved under them: close the
 * left of three and the range chart took the left chart's colours and its
 * indicators, and the chart beside it took the range chart's.
 *
 * The closed chart's own entry goes with it. Slots past the charts on screen
 * move too: they belong to charts a smaller layout put aside, and those come
 * back at the end of the row, which is now one place earlier.
 */
export function slotClosed(bySlot, closed) {
  if (!bySlot || typeof bySlot !== 'object') return bySlot
  const out = {}
  let changed = false
  for (const [k, v] of Object.entries(bySlot)) {
    const n = Number(k)
    if (!Number.isInteger(n) || n < closed) { out[k] = v; continue }
    changed = true
    if (n > closed) out[n - 1] = v
  }
  return changed ? out : bySlot
}

/**
 * A map keyed by slot, after the charts in slots `a` and `b` have traded
 * places: each one's indicators, colours and hidden levels go with it, so a
 * chart carried across the grid arrives looking as it did. A slot with
 * nothing set stays empty in its new place.
 */
export function slotsSwapped(bySlot, a, b) {
  if (!bySlot || typeof bySlot !== 'object' || a === b) return bySlot
  if (!(a in bySlot) && !(b in bySlot)) return bySlot
  const out = { ...bySlot }
  delete out[a]
  delete out[b]
  if (b in bySlot) out[a] = bySlot[b]
  if (a in bySlot) out[b] = bySlot[a]
  return out
}

/**
 * Store one of these, and say nothing when the browser will not.
 *
 * A private window, or one told to block site data, throws on setItem. Losing
 * the arrangement is a small thing; losing the render that was about to happen
 * is not, which is why every one of these writes has always been wrapped.
 */
export function savePrefs(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Private mode. The settings live for this session and no longer.
  }
}

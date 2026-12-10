import { parseHex } from '../../../shared/lib/hex.js'

/**
 * A colour as the pickers hold it: six hex digits, and two more when it is not
 * fully opaque.
 *
 * `#rrggbbaa` rather than an rgba() string or a separate opacity field, because
 * it is still one string in every place a colour already goes: the canvas takes
 * it as a fillStyle and multiplies its own globalAlpha on top, CSS takes it as a
 * background, and storage keeps it beside the six-digit ones without a second
 * key. A colour at full strength is written with six digits, as it always was,
 * so nothing saved before opacity existed reads any differently.
 */

const FULL = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i

/** The colour and its opacity, apart. Opacity is 0 to 1. */
export function splitAlpha(c) {
  const m = typeof c === 'string' && c.match(FULL)
  if (!m) return { hex: '', alpha: 1 }
  return {
    hex: `#${m[1].toLowerCase()}`,
    alpha: m[2] ? parseInt(m[2], 16) / 255 : 1,
  }
}

/** A six-digit colour at an opacity, dropping the alpha pair when it is full. */
export function withAlpha(hex, alpha) {
  const base = splitAlpha(hex).hex
  if (!base) return hex
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
  return a >= 255 ? base : `${base}${a.toString(16).padStart(2, '0')}`
}

/** Opacity as the slider shows it, a whole percent. */
export function alphaPercent(c) {
  return Math.round(splitAlpha(c).alpha * 100)
}

// ---- hue, saturation, value ------------------------------------------------
//
// The picker is a square of saturation against value under a strip of hue,
// which is the shape everybody has met in a paint program. HSV rather than HSL
// because that square is what HSV is: the top right corner is the pure hue,
// where in HSL it would be the middle of an edge.

/** h in degrees, s and v from 0 to 1. */
export function hexToHsv(hex) {
  const base = splitAlpha(hex).hex
  if (!base) return { h: 0, s: 0, v: 0 }
  const n = parseInt(base.slice(1), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h = (h * 60 + 360) % 360
  }
  return { h, s: max ? d / max : 0, v: max }
}

export function hsvToHex({ h, s, v }) {
  const f = (k) => {
    const x = (k + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1))
  }
  const c = (x) => Math.round(x * 255).toString(16).padStart(2, '0')
  return `#${c(f(5))}${c(f(3))}${c(f(1))}`
}

/** Six hex digits from whatever was typed, or null. See shared/lib/hex.js. */
export const parseTyped = parseHex

// ---- the colours somebody added ----------------------------------------------
//
// One list for every picker in the terminal, because a colour added while
// setting the candles is one somebody wants for their lines too. Kept in this
// browser, like the palette it sits beside (tb.palette.v1), and newest first.
// Capped at one row of the grid, eight. A full list takes no more: the plus
// is not offered until one is removed, see fullCustom. It used to drop the
// oldest to make room, which took away a colour somebody had chosen without
// them doing anything to it.

const KEY = 'tb.swatches.custom.v1'
export const CUSTOM_MAX = 8

let custom = null
const listeners = new Set()

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(v)
      ? v.filter((c) => /^#[0-9a-f]{6}$/.test(c)).slice(0, CUSTOM_MAX)
      : []
  } catch {
    return []
  }
}

function write(next) {
  custom = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* private window or full storage: the list still lasts the session */
  }
  for (const l of listeners) l()
}

export function customColours() {
  if (custom === null) custom = read()
  return custom
}

/** Whether the list has no room for another colour. */
export function fullCustom(list = customColours()) {
  return list.length >= CUSTOM_MAX
}

/**
 * Add a colour to the front. One already there moves to the front instead,
 * which a full list still allows, since nothing is added. A new one on a full
 * list is refused, and false says so.
 */
export function addCustomColour(hex) {
  const c = parseTyped(hex)
  if (!c) return false
  const cur = customColours()
  if (!cur.includes(c) && fullCustom(cur)) return false
  write([c, ...cur.filter((x) => x !== c)])
  return true
}

export function removeCustomColour(hex) {
  write(customColours().filter((x) => x !== hex))
}

export function subscribeCustom(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Test seam: forget what was read, so the next call reads storage again. */
export function resetCustomForTests() {
  custom = null
}

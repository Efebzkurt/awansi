import { describe, it, expect } from 'vitest'
import { SWATCHES, ALL_SWATCHES } from '../src/features/chart/lib/palette.js'

// OKLCH lightness, chroma and hue from an sRGB hex: the space the rows are
// built in, where equal numbers look equal.
function oklch(hex) {
  const n = parseInt(hex.slice(1), 16)
  const lin = (c) => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  return { L, C: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 }
}

const coloured = SWATCHES.slice(1)

describe('the swatch grid', () => {
  // A row that brightens partway along reads as shuffled: the amber row once
  // went orange, gold, orange, tan, orange.
  it('steps every row down in lightness from left to right', () => {
    for (const row of SWATCHES) {
      const ls = row.map((h) => oklch(h).L)
      for (let i = 1; i < ls.length; i++) {
        expect(ls[i], `${row[i]} after ${row[i - 1]}`).toBeLessThan(ls[i - 1])
      }
    }
  })

  // A step twice the size of its neighbours is a missing swatch, and one half
  // the size is two swatches nobody can tell apart.
  it('spaces every coloured row evenly', () => {
    for (const row of coloured) {
      const ls = row.map((h) => oklch(h).L)
      for (let i = 1; i < ls.length; i++) {
        expect(ls[i - 1] - ls[i], `${row[i - 1]} to ${row[i]}`).toBeGreaterThan(0.06)
        expect(ls[i - 1] - ls[i], `${row[i - 1]} to ${row[i]}`).toBeLessThan(0.1)
      }
    }
  })

  // A swatch off its row's hue pops out of it even at the right lightness:
  // the tan once in the browns, the lavender once in the purples.
  it('keeps every coloured row to one hue', () => {
    for (const row of coloured) {
      const [mid] = row.map(oklch).sort((a, b) => b.C - a.C)
      for (const hex of row) {
        const { h, C } = oklch(hex)
        // Near grey, hue is rounding noise rather than something the eye sees.
        if (C < 0.02) continue
        const off = Math.abs(((h - mid.h + 540) % 360) - 180)
        expect(off, `${hex} in the row of ${row[0]}`).toBeLessThanOrEqual(6)
      }
    }
  })

  it('offers each colour once', () => {
    expect(new Set(ALL_SWATCHES).size).toBe(ALL_SWATCHES.length)
  })

  // The classic candles, the accent and the grounds have to stay pickable, or
  // the grid marks nothing as in use for them.
  it('keeps the colours the defaults are drawn in', () => {
    for (const hex of ['#66bb6a', '#f7525f', '#0e1117', '#000000', '#f0b90b', '#26a69a']) {
      expect(ALL_SWATCHES).toContain(hex)
    }
  })
})

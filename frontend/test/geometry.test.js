/**
 * The arithmetic under the canvas.
 *
 * Every one of these decides something the eye reads rather than something the
 * code checks: how many decimals a gridline carries, how far apart two time
 * labels sit, whether the text on a tag can be seen against the tag. None of it
 * throws when it is wrong. It draws a chart whose axis says 0.084 six times, or
 * a price label in white on white, and the only detector is a person looking at
 * it, which is why this file exists now that the functions can be imported.
 */
import { describe, it, expect } from 'vitest'
import {
  inkOn,
  luminance,
  parseColour,
  clamp,
  fmtSigned,
  niceTicks,
  priceDecimals,
  timeStep,
} from '../src/features/chart/engine/geometry.js'
import { T } from '../src/features/chart/lib/theme'

describe('parseColour', () => {
  it('reads the two spellings the palettes are written in', () => {
    expect(parseColour('#fff')).toEqual([255, 255, 255])
    expect(parseColour('#26a69a')).toEqual([0x26, 0xa6, 0x9a])
    expect(parseColour('rgb(10, 20, 30)')).toEqual([10, 20, 30])
    expect(parseColour('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30])
  })

  it('answers nothing for anything else, rather than a colour it invented', () => {
    for (const junk of ['red', '#ff', '#12345', 'rgb(a, b, c)', '', null, undefined, 42]) {
      expect(parseColour(junk), String(junk)).toBe(null)
    }
  })
})

describe('luminance and inkOn', () => {
  // The bug this was written for: a drawing's tag takes the drawing's own
  // colour, drawings are light by design, and the price on the axis beside a
  // horizontal line was white on white.
  // Against the tokens rather than against two literals. Both inks are the
  // palette's to set now, a level's box is a block of its own colour with one
  // of these written on it, so what this has to hold is that the light and the
  // dark cases land on different sides, not that either is any particular hex.
  it('puts dark text on a light tag', () => {
    for (const light of ['#ffffff', '#d1d4dc', '#e9e9e9']) {
      expect(inkOn(light), light).toBe(T.inkDark)
    }
  })

  it('puts the light ink on a dark one', () => {
    for (const dark of ['#000000', '#161A21', '#26a69a']) {
      expect(inkOn(dark), dark).toBe(T.inkLight)
    }
  })

  // The reason they are tokens: a chart whose stop is a colour this pair was
  // never checked against still has to be readable, and the way out of that is
  // setting the ink rather than giving up on the stop.
  it('follows an ink the palette has changed', () => {
    const was = { light: T.inkLight, dark: T.inkDark }
    try {
      T.inkLight = '#ffee00'
      T.inkDark = '#101010'
      expect(inkOn('#000000')).toBe('#ffee00')
      expect(inkOn('#ffffff')).toBe('#101010')
    } finally {
      T.inkLight = was.light
      T.inkDark = was.dark
    }
  })

  // Green and grey of the same brightness have to land on the same side of the
  // threshold, which is the whole reason this is the sRGB luminance rather than
  // an average of three numbers.
  it('weighs the channels rather than averaging them', () => {
    expect(luminance('#00ff00')).toBeGreaterThan(luminance('#0000ff'))
    expect(luminance('#ffffff')).toBeCloseTo(1, 6)
    expect(luminance('#000000')).toBe(0)
  })

  it('keeps the light ink it always had for a colour it cannot read', () => {
    expect(luminance('chartreuse')).toBe(null)
    expect(inkOn('chartreuse')).toBe(T.inkLight)
  })
})

describe('clamp', () => {
  it('holds a value between two bounds', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
  })
})

describe('fmtSigned', () => {
  // A distance from a price is only readable with its sign. `fmt` drops a
  // leading plus, which is right for a price and wrong for a distance.
  it('keeps the plus', () => {
    expect(fmtSigned(12.5, 2)).toBe('+12.50')
    expect(fmtSigned(-12.5, 2)).toBe('-12.50')
    expect(fmtSigned(0, 2)).toBe('+0.00')
  })
})

describe('niceTicks', () => {
  it('picks values a human would pick', () => {
    for (const [lo, hi] of [[0, 100], [0.084, 0.085], [59000, 61000]]) {
      const got = niceTicks(lo, hi, 6)
      expect(got.length, `${lo}..${hi}`).toBeGreaterThan(1)
      const step = got[1] - got[0]
      // 1, 2, 2.5 or 5 times a power of ten, whatever the scale.
      const norm = step / Math.pow(10, Math.floor(Math.log10(step)))
      expect([1, 2, 2.5, 5].some((n) => Math.abs(norm - n) < 1e-9), String(step)).toBe(true)
    }
  })

  it('stays inside the range it was given', () => {
    const got = niceTicks(10, 20, 5)
    expect(Math.min(...got)).toBeGreaterThanOrEqual(10)
    expect(Math.max(...got)).toBeLessThanOrEqual(20)
  })

  // A chart that has not been sized yet, or one bar of a flat market.
  it('answers nothing rather than looping forever on a range of zero', () => {
    expect(niceTicks(100, 100, 6)).toEqual([])
    expect(niceTicks(100, 50, 6)).toEqual([])
    expect(niceTicks(NaN, 10, 6)).toEqual([])
  })
})

describe('priceDecimals', () => {
  // The bug: a fixed table stopped at three places, and DOGEUSDT spans about
  // 0.001 across a screen, so six gridlines carried three distinct numbers.
  it('gives a narrow span enough places to tell its gridlines apart', () => {
    expect(priceDecimals(0.001)).toBeGreaterThanOrEqual(4)
  })

  it('does not decorate a wide one', () => {
    expect(priceDecimals(1000)).toBe(0)
    expect(priceDecimals(2000)).toBe(0)
  })

  it('narrower spans never get fewer places than wider ones', () => {
    const spans = [10000, 1000, 100, 10, 1, 0.1, 0.01, 0.001, 0.0001]
    const got = spans.map(priceDecimals)
    expect(got).toEqual([...got].sort((a, b) => a - b))
  })

  it('has both ends, so a label is neither empty nor a string of noise', () => {
    expect(priceDecimals(1e-30)).toBe(8)
    expect(priceDecimals(0)).toBe(2)
    expect(priceDecimals(NaN)).toBe(2)
  })
})

describe('timeStep', () => {
  // The bug: eight labels was right at one width and unreadable at another,
  // a four-pane layout gives each chart about a third of the window, and eight
  // labels across 600px overlapped into "2026 214Aug 2026 215Aug".
  it('spaces labels further apart on a narrower chart', () => {
    const wide = timeStep(500, 60000, 1800)
    const narrow = timeStep(500, 60000, 400)
    expect(narrow).toBeGreaterThan(wide)
  })

  it('leaves room for the widest label the axis draws', () => {
    const step = timeStep(500, 60000, 600)
    expect(500 / step).toBeLessThanOrEqual(600 / 132)
  })

  it('is a round number of minutes, not whatever the division gave', () => {
    const nice = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440, 2880, 10080]
    for (const w of [300, 600, 900, 1400, 1920]) {
      expect(nice, `width ${w}`).toContain(timeStep(400, 60000, w))
    }
  })

  it('never labels every bar twice, and assumes a width when given none', () => {
    expect(timeStep(10, 60000, 1800)).toBeGreaterThanOrEqual(1)
    expect(timeStep(400, 60000, 0)).toBe(timeStep(400, 60000, 900))
  })
})

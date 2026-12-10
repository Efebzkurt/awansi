/**
 * What comes back out of localStorage, and what happens when it will not.
 *
 * Everything here parses a string somebody else's code wrote, in a browser that
 * may refuse to hand it over at all. Each function has a fallback for that and
 * none of them had ever been run: a private window, a cleared key, a half-
 * written value from a version that no longer exists.
 *
 * The failure if one is wrong is a terminal that will not open, these run
 * inside useState initialisers, before anything is drawn.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import {
  IND_KEY,
  IND_PANES_KEY,
  PAL_PANES_KEY,
  mergeIndicators,
  loadIndSeed,
  loadIndByPane,
  loadPaneColours,
  savePrefs,
} from '../src/features/chart/lib/paneprefs.js'
import { DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('mergeIndicators', () => {
  // A setting added in a later version arrives with a value rather than
  // undefined, which is what the merge is for.
  it('fills in from the defaults', () => {
    const got = mergeIndicators({})
    expect(Object.keys(got).sort()).toEqual(Object.keys(DEFAULT_INDICATORS).sort())
  })

  it('keeps what was saved, over the default', () => {
    const key = Object.keys(DEFAULT_INDICATORS)[0]
    const got = mergeIndicators({ [key]: { on: true, period: 99 } })
    expect(got[key].on).toBe(true)
    expect(got[key].period).toBe(99)
  })

  // Per setting, not per file: an old save missing half the indicators still
  // gets the other half from the defaults.
  it('merges each setting rather than replacing the set', () => {
    const key = Object.keys(DEFAULT_INDICATORS)[0]
    const got = mergeIndicators({ [key]: { on: true } })
    for (const k of Object.keys(DEFAULT_INDICATORS[key])) {
      expect(got[key][k]).toBeDefined()
    }
  })

  it('ignores anything that is not a set of settings', () => {
    for (const junk of [null, undefined, 'a string', 42, []]) {
      expect(mergeIndicators(junk), String(junk)).toEqual(DEFAULT_INDICATORS)
    }
  })

  // A key holding a string where an object belongs is a save from a version
  // that stored it differently, and taking it would put a string where the
  // chart reads a period off.
  it('ignores a setting that is not an object', () => {
    const key = Object.keys(DEFAULT_INDICATORS)[0]
    expect(mergeIndicators({ [key]: 'on' })[key]).toEqual(DEFAULT_INDICATORS[key])
  })

  it('does not mutate the defaults', () => {
    const key = Object.keys(DEFAULT_INDICATORS)[0]
    const before = structuredClone(DEFAULT_INDICATORS)
    mergeIndicators({ [key]: { on: !DEFAULT_INDICATORS[key].on } })
    expect(DEFAULT_INDICATORS).toEqual(before)
  })
})

describe('loadIndSeed', () => {
  it('is the defaults when nothing was ever saved', () => {
    expect(loadIndSeed()).toEqual(DEFAULT_INDICATORS)
  })

  it('reads what was saved', () => {
    const key = Object.keys(DEFAULT_INDICATORS)[0]
    localStorage.setItem(IND_KEY, JSON.stringify({ [key]: { on: true } }))
    expect(loadIndSeed()[key].on).toBe(true)
  })

  it('answers the defaults rather than throwing on a half-written value', () => {
    localStorage.setItem(IND_KEY, '{not json')
    expect(loadIndSeed()).toEqual(DEFAULT_INDICATORS)
  })

  // A browser told to block site data throws on read, not just on write.
  it('answers the defaults when the browser will not read at all', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('access denied')
    })
    expect(loadIndSeed()).toEqual(DEFAULT_INDICATORS)
  })
})

describe('loadIndByPane', () => {
  it('is empty when nothing was saved', () => {
    expect(loadIndByPane()).toEqual({})
  })

  it('merges every pane it finds against the defaults', () => {
    const key = Object.keys(DEFAULT_INDICATORS)[0]
    localStorage.setItem(IND_PANES_KEY, JSON.stringify({ 0: { [key]: { on: true } } }))
    const got = loadIndByPane()
    expect(got['0'][key].on).toBe(true)
    expect(Object.keys(got['0']).sort()).toEqual(Object.keys(DEFAULT_INDICATORS).sort())
  })

  it('is empty rather than a throw on anything unreadable', () => {
    localStorage.setItem(IND_PANES_KEY, 'null}')
    expect(loadIndByPane()).toEqual({})
  })
})

describe('loadPaneColours', () => {
  it('is empty when nothing was saved', () => {
    expect(loadPaneColours()).toEqual({})
  })

  it('reads what was saved', () => {
    localStorage.setItem(PAL_PANES_KEY, JSON.stringify({ 0: { up: '#0f0' } }))
    expect(loadPaneColours()['0'].up).toBe('#0f0')
  })

  // JSON.parse('null') and JSON.parse('7') both succeed and neither is a map of
  // palettes, so the type check is not decoration.
  it('is empty for a value that parses but is not a map', () => {
    for (const junk of ['null', '7', '"a string"']) {
      localStorage.setItem(PAL_PANES_KEY, junk)
      expect(loadPaneColours(), junk).toEqual({})
    }
  })

  it('is empty rather than a throw on a half-written value', () => {
    localStorage.setItem(PAL_PANES_KEY, '{')
    expect(loadPaneColours()).toEqual({})
  })
})

describe('savePrefs', () => {
  it('writes what it is given', () => {
    savePrefs('tb.test', { a: 1 })
    expect(JSON.parse(localStorage.getItem('tb.test'))).toEqual({ a: 1 })
  })

  // Losing the arrangement is a small thing. Losing the render that was about
  // to happen is not, and a private window throws here.
  it('says nothing when the browser refuses to store', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    expect(() => savePrefs('tb.test', { a: 1 })).not.toThrow()
  })
})

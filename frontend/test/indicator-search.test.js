import { describe, it, expect } from 'vitest'
import { CATALOGUE, matchRank } from '../src/features/chart/lib/catalogue.js'

// The catalogue as the dialog orders it under a search, sections aside.
function search(q) {
  const words = q.toLowerCase().split(/\s+/)
  return CATALOGUE
    .map((c) => ({ c, r: matchRank(c, words) }))
    .filter((x) => x.r != null)
    .sort((x, y) => x.r - y.r || x.c.name.localeCompare(y.c.name))
    .map((x) => x.c.name)
}

describe('indicator search', () => {
  it('puts names that start with the query ahead of a match in the terms', () => {
    const got = search('cha')
    expect(got.slice(0, 2)).toEqual(['Chaikin Money Flow', 'Chande Momentum Oscillator'])
    expect(got.indexOf('Aroon')).toBeGreaterThan(got.indexOf('Donchian Channel'))
  })

  it('finds only the anchored VWAP for "anchor"', () => {
    expect(search('anchor')).toEqual(['Anchored VWAP'])
  })

  it('still needs every word to match', () => {
    expect(search('chaikin zzz')).toEqual([])
  })

  it('treats the short name as a word of the name', () => {
    expect(search('cmf')[0]).toBe('Chaikin Money Flow')
  })
})

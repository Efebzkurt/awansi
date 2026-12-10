import { describe, expect, it } from 'vitest'
import { ENTRY_ITEMS, entryItemClass } from '../src/shared/lib/menu.js'

// The four ways in, grouped by the kind of order and not by the side: both
// limits, then both markets, long above short in each pair. The kind is the
// choice being made first, so the two items that are the same kind sit
// together, and the side reads down the list the same way twice.
describe('the order the right-click menu offers the four entries', () => {
  it('lists both limits, then both markets, long before short', () => {
    expect(ENTRY_ITEMS.map((i) => i.label)).toEqual([
      'Limit Long', 'Limit Short', 'Market Long', 'Market Short',
    ])
  })

  it('fires each one with the side and kind its label says', () => {
    expect(ENTRY_ITEMS.map((i) => [i.side, i.kind])).toEqual([
      ['long', 'limit'], ['short', 'limit'], ['long', 'market'], ['short', 'market'],
    ])
  })
})

// Green and red on this menu mean a side is about to be taken at the market,
// which is the item that goes straight to the exchange when the second click
// lands. A limit is a line drawn at the price the menu was opened at, and
// painting it the same way said something about it that is not true of it.
describe('colour on the right-click menu entries', () => {
  it('paints a market order with the side it takes', () => {
    expect(entryItemClass('market', 'long')).toBe('ctx-item long')
    expect(entryItemClass('market', 'short')).toBe('ctx-item short')
  })

  it('leaves a limit with no side colour at all', () => {
    expect(entryItemClass('limit', 'long')).toBe('ctx-item')
    expect(entryItemClass('limit', 'short')).toBe('ctx-item')
  })
})

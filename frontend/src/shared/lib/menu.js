// What the right-click menu's entry items are called, which is what decides
// whether they are painted.
//
// Only a market order carries its side's colour. Green and red are what this
// terminal uses for a side being taken, and at the market that is what the
// second click does. A limit is a line put at the price the menu was opened
// at: nothing is taken, nothing is sold, and until it fills there is no side
// to show. Painted the same, the two items read as the same kind of thing
// under two names.
export function entryItemClass(kind, side) {
  return kind === 'market' ? `ctx-item ${side}` : 'ctx-item'
}

// The four ways in, in the order the menu offers them. Grouped by the kind of
// order, both limits and then both markets, with long above short in each
// pair. The kind is the first word of every label because it is the part that
// differs, and a list grouped by it lets the eye stop at the pair it wants and
// then pick a side, rather than reading all four to find one. A limit takes
// the price the menu was opened at; a market has no price to take and draws at
// the live one.
export const ENTRY_ITEMS = [
  { kind: 'limit', side: 'long', label: 'Limit Long' },
  { kind: 'limit', side: 'short', label: 'Limit Short' },
  { kind: 'market', side: 'long', label: 'Market Long' },
  { kind: 'market', side: 'short', label: 'Market Short' },
]

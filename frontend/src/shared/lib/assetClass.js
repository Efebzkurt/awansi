// What a market tracks. The daemon files each one (the venue does not say):
// Hyperliquid's main list is crypto, and its xyz exchange lists shares,
// indices, commodities, currencies and companies not yet listed anywhere.

export const CLASSES = [
  { id: 'crypto', label: 'Crypto' },
  { id: 'stock', label: 'Stocks' },
  { id: 'index', label: 'Indices' },
  { id: 'commodity', label: 'Commodities' },
  { id: 'fx', label: 'FX' },
  { id: 'preipo', label: 'Pre-IPO' },
  { id: 'other', label: 'Other' },
]

/** A market's class; a market from before classes were sent is crypto. */
export function classOf(inst) {
  return inst?.class || (inst?.dex ? 'other' : 'crypto')
}

/** The short word for one class, singular, for a row's tag. */
export function classTag(id) {
  switch (id) {
    case 'stock': return 'Stock'
    case 'index': return 'Index'
    case 'commodity': return 'Commodity'
    case 'fx': return 'FX'
    case 'preipo': return 'Pre-IPO'
    case 'crypto': return 'Crypto'
    default: return 'Other'
  }
}

/**
 * The classes worth offering as a filter for this list: All, then each class
 * at least one market is in, in the order above.
 */
export function classFilters(list) {
  const have = new Set((list || []).map(classOf))
  return [{ id: 'all', label: 'All' }, ...CLASSES.filter((c) => have.has(c.id))]
}

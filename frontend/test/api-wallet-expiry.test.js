import { describe, expect, it } from 'vitest'

import { expiry } from '../src/features/exchanges/HyperliquidConnect.jsx'

// The date an API wallet expires is written in the product's own locale, day
// month year, never the browser's: a Turkish Chrome printed "6 Nis 2027".
describe('the API wallet expiry date', () => {
  it('is written day, month, year in English whatever the browser is set to', () => {
    const ms = Date.UTC(2027, 3, 6, 12)
    expect(expiry(ms, Date.UTC(2026, 9, 9)).date).toBe('6 Apr 2027')
  })
})

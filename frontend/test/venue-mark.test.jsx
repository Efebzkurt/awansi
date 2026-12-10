import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import { VenueMark } from '../src/features/account/blotter/VenueMark.jsx'
import { nameOf } from '../src/shared/lib/venues.js'

// The order, position and history rows mark the exchange with its square logo.

afterEach(cleanup)

describe('the exchange mark on a row', () => {

  it('is the square Hyperliquid logo', () => {
    const { container } = render(<VenueMark venue="hyperliquid" symbol="BTC" />)
    expect(container.querySelector('img').getAttribute('src')).toContain('hyperliquid.svg')
  })

  // Propr is an exchange of its own, so a row on it carries Propr's mark,
  // never Hyperliquid's and never a bare word.
  it('is Propr\'s own logo on a Propr row', () => {
    const { container } = render(<VenueMark venue="propr" symbol="BTCUSDC" />)
    const img = container.querySelector('img.ord-venue')
    expect(img.getAttribute('src')).toContain('propr.svg')
    expect(img.getAttribute('alt')).toBe('Propr')
  })

  it('names Propr as Propr writes itself', () => {
    expect(nameOf('propr')).toBe('Propr')
  })
})

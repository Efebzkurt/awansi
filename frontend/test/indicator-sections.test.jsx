import { afterEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import Indicators from '../src/features/chart/Indicators.jsx'
import { DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'

/**
 * Ticking or starring an indicator copies it into a section above, and leaves
 * it where it was under All Indicators.
 *
 * It used to move: ticked, a row left All Indicators for Open Indicators, and
 * the reader lost their place in the list they were reading down.
 */

afterEach(() => {
  cleanup()
  try { localStorage.clear() } catch { /* nothing stored */ }
})

function Dialog() {
  const [value, setValue] = useState(() => {
    const off = {}
    for (const [k, v] of Object.entries(DEFAULT_INDICATORS)) off[k] = { ...v, on: false }
    return off
  })
  return <Indicators value={value} onChange={setValue} onClose={() => {}} />
}

// The rows under one heading, by indicator name.
function section(container, title) {
  const names = []
  let inside = false
  for (const row of container.querySelectorAll('[data-row]')) {
    const head = row.querySelector('.ind-head')
    if (head) inside = head.textContent === title
    if (!inside) continue
    names.push(row.querySelector('.ind-name')?.textContent)
  }
  return names
}

const rowIn = (container, title, name) =>
  [...container.querySelectorAll(`[data-row^="${title}:"]`)]
    .find((r) => r.querySelector('.ind-name')?.textContent === name)

describe('the indicator list', () => {
  it('keeps a ticked indicator under All Indicators, ticked, and adds it to Open Indicators', () => {
    const { container } = render(<Dialog />)
    const name = container.querySelector('[data-row^="All Indicators:"] .ind-name').textContent
    expect(section(container, 'Open Indicators')).toEqual([])

    fireEvent.click(within(rowIn(container, 'All Indicators', name)).getAllByRole('button')
      .find((b) => b.classList.contains('ind-tick')))

    expect(section(container, 'Open Indicators')).toEqual([name])
    expect(section(container, 'All Indicators')).toContain(name)
    const tick = rowIn(container, 'All Indicators', name).querySelector('.ind-tick')
    expect(tick.getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps a starred indicator under All Indicators too, starred, and adds it to Favourites', () => {
    const { container } = render(<Dialog />)
    const name = container.querySelector('[data-row^="All Indicators:"] .ind-name').textContent

    fireEvent.click(rowIn(container, 'All Indicators', name).querySelector('.ind-fav'))

    expect(section(container, 'Favourites')).toEqual([name])
    expect(section(container, 'All Indicators')).toContain(name)
    const star = rowIn(container, 'All Indicators', name).querySelector('.ind-fav')
    expect(star.getAttribute('aria-pressed')).toBe('true')
  })
})

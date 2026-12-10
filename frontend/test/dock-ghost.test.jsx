import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { DockGhost } from '../src/app/dock/DockPlacer.jsx'
import { WIDGETS } from '../src/app/dock/dock.js'

afterEach(cleanup)

// The place held open for a new widget is the widget's own width, the one it
// was last dragged to, and never under its floor, so the row gives way for it
// exactly as it will once the widget is there.
describe('the place held open for a new widget', () => {
  it('is the widget\'s width, with its floor under it', () => {
    const { container } = render(<DockGhost id="watchlist" width={400} />)
    const el = container.querySelector('.dock-ghost')
    expect(el.style.width).toBe('400px')
    expect(el.style.minWidth).toBe(`${WIDGETS.watchlist.width.min}px`)
    expect(el.textContent).toContain('Watchlist')
  })

  it('is the widget\'s first width when it has never been dragged', () => {
    const { container } = render(<DockGhost id="trades" />)
    expect(container.querySelector('.dock-ghost').style.width).toBe(`${WIDGETS.trades.width.initial}px`)
  })
})

describe('the place kept while aiming at a column', () => {
  it('is drawn faint', () => {
    const { container } = render(<DockGhost id="book" idle />)
    expect(container.querySelector('.dock-ghost').className).toContain('is-idle')
  })
})

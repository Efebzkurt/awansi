import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import AddWidget from '../src/app/dock/AddWidget.jsx'
import { ADDABLE, WIDGETS } from '../src/app/dock/dock.js'

afterEach(cleanup)

const hub = (over = {}) => render(
  <AddWidget dock={['chart', 'book']} onPick={() => {}} {...over} />,
).container

// The header's add-widget button opens the widget hub: a column of cards in
// from the right, one per widget, each its name over a picture of it.
describe('the widget hub', () => {
  it('opens a card with a picture for every widget that can be added', () => {
    const c = hub()
    expect(c.querySelector('.hub')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))
    const cards = [...c.querySelectorAll('.hub-card')]
    expect(cards.map((n) => n.querySelector('.hub-title').textContent))
      .toEqual(ADDABLE.map((id) => WIDGETS[id].title))
    for (const card of cards) expect(card.querySelector('svg.pv')).not.toBeNull()
  })

  it('keeps a widget already on the desk, unpressable and saying so', () => {
    const c = hub()
    fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))
    const book = screen.getByLabelText('Order book, on screen')
    expect(book).toBeDisabled()
    expect(book.querySelector('.hub-here')).toHaveTextContent('On screen')
    expect(c.querySelector('[aria-label="Add Trades"] .hub-plus')).not.toBeNull()
  })

  // A sixth widget on a laptop left the chart 208 pixels wide. With no room
  // for a column of its own and nothing to share one with, a widget's card
  // says so and cannot be picked.
  it('keeps a widget there is no room for, unpressable and saying so', () => {
    const onPick = vi.fn()
    const c = hub({ dock: ['chart', 'ticket'], onPick, roomFor: (id) => id !== 'funding' })
    fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))
    const funding = screen.getByLabelText('Funding & open interest, no room')
    expect(funding).toBeDisabled()
    expect(funding.querySelector('.hub-here')).toHaveTextContent('No room')
    fireEvent.click(funding)
    expect(onPick).not.toHaveBeenCalled()
    expect(c.querySelector('[aria-label="Add Trades"] .hub-plus')).not.toBeNull()
  })

  // With a widget to share a column with, there is still a place for it:
  // under or over that one.
  it('offers a widget there is no column for in a column, beside one it can share with', () => {
    const onPick = vi.fn()
    hub({ dock: ['chart', 'ticket', { stack: ['book', 'trades'], sizes: [0.5, 0.5] }], onPick, roomFor: () => false })
    fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))
    // On screen is said first, a widget in a column included.
    expect(screen.getByLabelText('Trades, on screen')).toBeDisabled()
    const funding = screen.getByLabelText('Add Funding & open interest in a column')
    expect(funding.querySelector('.hub-here')).toHaveTextContent('In a column')
    fireEvent.click(funding)
    expect(onPick).toHaveBeenCalledWith('funding', expect.anything())
  })

  it('hands the chosen widget to the placement and closes', () => {
    const onPick = vi.fn()
    const c = hub({ onPick })
    fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))
    fireEvent.click(screen.getByLabelText('Add Trades'))
    expect(onPick).toHaveBeenCalledWith('trades', expect.anything())
    expect(c.querySelector('.hub')).toBeNull()
  })

  it('closes on Escape and on the dimmed desk, with no button of its own', () => {
    const c = hub()
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))

    open()
    expect(c.querySelector('.hub button:not(.hub-card)')).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(c.querySelector('.hub')).toBeNull()

    open()
    fireEvent.mouseDown(c.querySelector('.hub-scrim'))
    expect(c.querySelector('.hub')).toBeNull()
  })

  it('offers the sign-in instead when the desk cannot be arranged', () => {
    const onLocked = vi.fn()
    const c = hub({ locked: true, onLocked })
    fireEvent.click(screen.getByRole('button', { name: 'Add Widget' }))
    expect(onLocked).toHaveBeenCalled()
    expect(c.querySelector('.hub')).toBeNull()
  })
})

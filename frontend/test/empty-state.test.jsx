import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import EmptyState from '../src/shared/ui/EmptyState.jsx'
import Watchlist from '../src/features/watchlist/Watchlist.jsx'

afterEach(cleanup)

// One empty state for every list in the terminal: the blotter's tabs, the
// trades, the watchlist and the funding widget. A mark of what is missing and
// a sentence, never a bare line of text in a corner.
describe('the empty state', () => {
  it('draws a mark and the sentence it is given', () => {
    const c = render(<EmptyState mark="list">Nothing here.</EmptyState>).container
    expect(c.querySelector('.empty-state .empty-mark')).not.toBeNull()
    expect(c.querySelector('.empty-state p')).toHaveTextContent('Nothing here.')
  })

  it('draws a different mark for each kind of thing missing', () => {
    const paths = (mark) => render(<EmptyState mark={mark}>x</EmptyState>).container
      .querySelector('.empty-mark').innerHTML
    const drawn = ['order', 'position', 'list', 'rate'].map(paths)
    expect(new Set(drawn).size).toBe(4)
  })

  it('is what the watchlist shows with nothing on it', () => {
    const c = render(
      <Watchlist rows={[]} tickers={{}} instruments={{}} current=""
        venue="hyperliquid" onPick={() => {}} onChange={() => {}} onClose={() => {}} />,
    ).container
    const empty = c.querySelector('.empty-state.watch-empty')
    expect(empty).toHaveTextContent('Nothing on the list. Use the edit button to add a symbol.')
    expect(empty.querySelector('.empty-mark')).not.toBeNull()
  })
})

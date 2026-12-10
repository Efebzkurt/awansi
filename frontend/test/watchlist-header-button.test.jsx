import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import WatchlistButton from '../src/app/WatchlistButton.jsx'
import { createMarketStore, MarketContext } from '../src/features/market/store.js'

// The watchlist is not a widget on the desk any more. It opens under its
// button at the top right, over the desk, and goes away on Escape, on a press
// elsewhere, on its own cross, or on the button again.

afterEach(cleanup)

const rows = [{ symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC', name: '' }]
function mount(extra = {}) {
  const onPick = vi.fn()
  const watchProps = {
    rows, instruments: {}, venue: 'hyperliquid', onChange: vi.fn(), current: 'ETHUSDC',
    onPick, canEdit: true, onLocked: vi.fn(), ...extra,
  }
  render(
    <MarketContext.Provider value={createMarketStore()}>
      <WatchlistButton watchProps={watchProps} tipFor={() => ({})} />
      <div data-testid="desk">desk</div>
    </MarketContext.Provider>,
  )
  return { onPick }
}

const button = () => screen.getByRole('button', { name: 'Watchlist' })
const panel = () => screen.queryByRole('dialog', { name: 'Watchlist' })

describe('the watchlist button', () => {
  it('opens the watchlist under it and closes it again', () => {
    mount()
    expect(panel()).toBeNull()
    fireEvent.click(button())
    expect(panel()).not.toBeNull()
    expect(button().getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button())
    expect(panel()).toBeNull()
  })

  it('puts it away on Escape and on a press elsewhere', () => {
    mount()
    fireEvent.click(button())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(panel()).toBeNull()
    fireEvent.click(button())
    fireEvent.pointerDown(screen.getByTestId('desk'))
    fireEvent.mouseDown(screen.getByTestId('desk'))
    expect(panel()).toBeNull()
  })

  it('picks a market from a row and stays open for the next', () => {
    const { onPick } = mount()
    fireEvent.click(button())
    fireEvent.click(screen.getByRole('button', { name: /BTC/ }))
    expect(onPick).toHaveBeenCalledWith('BTCUSDC')
    expect(panel()).not.toBeNull()
  })
})

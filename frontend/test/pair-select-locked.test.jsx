/**
 * A widget's pair, locked: shown, with no way to change it.
 *
 * The phone's book, trades and funding read the one chart the phone draws,
 * so their pair is the chart's and nothing else. Shown, so the reader knows
 * which market the figures are for; not a button, so it cannot be changed
 * there.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../src/features/market/SymbolPicker.jsx', () => ({ default: () => <div data-testid="picker" /> }))
const { default: PairSelect } = await import('../src/shared/ui/PairSelect.jsx')

afterEach(cleanup)

describe('PairSelect', () => {
  it('locked, names the pair and offers nothing to press', () => {
    render(<PairSelect symbol="SOLUSDC" onPick={vi.fn()} venue="hyperliquid" locked />)
    expect(screen.getByText('SOLUSDC')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    // No box either: the boxed select is what reads as something to press.
    expect(document.querySelector('.sel-btn')).toBeNull()
  })

  it('locked with somewhere to go, is the plain name as a button that goes there', () => {
    const go = vi.fn()
    render(<PairSelect symbol="SOLUSDC" venue="hyperliquid" locked onPress={go} />)
    fireEvent.click(screen.getByRole('button', { name: /SOLUSDC, open its chart/ }))
    expect(go).toHaveBeenCalled()
    expect(document.querySelector('.sel-btn')).toBeNull()
  })

  it('unlocked, is the button that opens the search', () => {
    render(<PairSelect symbol="SOLUSDC" onPick={vi.fn()} venue="hyperliquid" />)
    expect(screen.getByRole('button', { name: /SOLUSDC/ })).toBeTruthy()
  })
})

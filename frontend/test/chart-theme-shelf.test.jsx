import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import ChartTheme from '../src/features/chart/ChartTheme.jsx'
import { DEFAULT_SHELF, PRESETS, readShelf } from '../src/features/chart/lib/theme.js'

/**
 * The panel's own themes: the presets until the reader changes them, a theme
 * from Browse themes added, one never used taken off, and a custom theme deleted.
 * Kept on Save with the charts' colours.
 */
describe('the theme panel shelf', () => {
  afterEach(cleanup)

  const open = (props = {}) => {
    const onShelf = vi.fn()
    const onCustoms = vi.fn()
    render(
      <ChartTheme
        coloursFor={() => ({ ...PRESETS[0] })}
        onColoursAt={vi.fn()}
        onShelf={onShelf}
        onCustoms={onCustoms}
        {...props}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    return { onShelf, onCustoms }
  }
  const panel = () => screen.getByRole('dialog', { name: 'chart theme' })
  const library = () => screen.getByRole('dialog', { name: 'all chart themes' })

  it('shows the presets until the reader changes them', () => {
    open()
    for (const t of PRESETS) expect(within(panel()).getByRole('button', { name: t.name })).toBeInTheDocument()
    expect(within(panel()).queryByRole('button', { name: 'Caffeinated' })).toBeNull()
  })

  it('takes Blue off the panel and keeps the list on Save', () => {
    const { onShelf } = open()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Remove Blue' }))
    expect(within(panel()).queryByRole('button', { name: 'Blue' })).toBeNull()
    expect(onShelf).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onShelf).toHaveBeenCalledWith(DEFAULT_SHELF.filter((id) => id !== 'blue'))
  })

  it('puts Caffeinated on the panel from Browse themes, and takes it off again there', () => {
    const { onShelf } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    const keep = within(library()).getByRole('button', { name: 'Keep Caffeinated on the panel' })
    expect(keep).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(keep)
    expect(keep).toHaveAttribute('aria-pressed', 'true')
    // Blue is on the panel already, so its corner is pressed.
    expect(within(library()).getByRole('button', { name: 'Keep Blue on the panel' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(library()).getByRole('button', { name: 'Save' }))
    expect(onShelf).toHaveBeenLastCalledWith([...DEFAULT_SHELF, 'caffeinated'])
  })

  it('puts the panel back to the presets from the reset in Browse themes', () => {
    const { onShelf } = open({ shelf: ['caffeinated'] })
    expect(within(panel()).queryByRole('button', { name: 'Classic' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    fireEvent.click(within(library()).getByRole('button', { name: 'Panel back to the presets' }))
    fireEvent.click(within(library()).getByRole('button', { name: 'Save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onShelf).toHaveBeenLastCalledWith([...DEFAULT_SHELF])
  })

  it('lights Browse themes with the name of a theme the panel no longer offers', () => {
    // The chart is in Classic, and Classic is taken off the panel.
    open()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Remove Classic' }))
    const all = screen.getByRole('button', { name: 'Browse themes' })
    expect(all).toHaveAttribute('aria-pressed', 'true')
    expect(all).toHaveTextContent('Classic')
  })

  it('deletes a custom theme from its cross, and keeps the rest on Save', () => {
    const two = PRESETS.slice(1, 3).map(({ up, down, bg, upBorder, downBorder }) => ({ up, down, bg, upBorder, downBorder }))
    const { onCustoms } = open({ customs: two })
    fireEvent.click(within(panel()).getByRole('button', { name: 'Delete Custom 1' }))
    // No question first, and the one left is numbered one.
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(within(panel()).queryByRole('button', { name: 'Custom 2' })).toBeNull()
    expect(within(panel()).getByRole('button', { name: 'Custom 1' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onCustoms).toHaveBeenCalledWith([two[1]])
  })
})

describe('a kept shelf', () => {
  it('reads as the presets when there is none', () => {
    expect(readShelf(null)).toEqual([...DEFAULT_SHELF])
    expect(readShelf('not json')).toEqual([...DEFAULT_SHELF])
    expect(readShelf('{"a":1}')).toEqual([...DEFAULT_SHELF])
  })

  it('stays empty when every theme was taken off', () => {
    expect(readShelf('[]')).toEqual([])
  })

  it('lets go of ids no longer on offer and of a second copy', () => {
    expect(readShelf('["caffeinated","gone","caffeinated","blue"]')).toEqual(['caffeinated', 'blue'])
    expect(readShelf(['payout', 7])).toEqual(['payout'])
  })
})

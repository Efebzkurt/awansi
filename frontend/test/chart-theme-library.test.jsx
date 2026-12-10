import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import ChartTheme from '../src/features/chart/ChartTheme.jsx'
import {
  DARK_INK, LIBRARY, LIGHT_INK, MARK_DEFAULTS, PRESETS, THEMES, chartVars, fullPalette, isLight, presetOf,
} from '../src/features/chart/lib/theme.js'

/**
 * Browse themes: every theme, in a dialog off the theme panel, picked the way a
 * preset is and kept by the panel's Save. Half of them are on a light ground,
 * so a light ground draws its words and its own marks dark.
 */
describe('the theme library', () => {
  afterEach(cleanup)

  const openPanel = (set = vi.fn()) => {
    render(<ChartTheme coloursFor={() => ({ ...PRESETS[0] })} onColoursAt={set} />)
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    return set
  }
  const library = () => screen.getByRole('dialog', { name: 'all chart themes' })

  it('holds the chartthemes palettes, each once, and no Mint', () => {
    expect(LIBRARY).toHaveLength(32)
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length)
    expect(THEMES.some((t) => /mint/i.test(t.name))).toBe(false)
    for (const t of LIBRARY) {
      for (const k of ['up', 'down', 'bg', 'upBorder', 'downBorder']) expect(t[k]).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  // The plus among the tiles makes your own, and only a hover tip said so,
  // which a phone never shows: somebody after more themes pressed it and got a
  // copy to edit. It says Custom under the plus, and the way to the rest of
  // the themes says Browse themes.
  it('says which button makes a theme and which shows the rest', () => {
    openPanel()
    expect(screen.getByRole('button', { name: 'New custom theme' })).toHaveTextContent('Custom')
    expect(screen.getByRole('button', { name: 'Browse themes' })).toHaveTextContent('Browse themes')
  })

  it('opens from Browse themes with every theme in it', () => {
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    for (const t of THEMES) {
      expect(within(library()).getByRole('button', { name: t.name })).toBeInTheDocument()
    }
  })

  it('picks a light theme, keeps it on Save, and leaves the panel open', () => {
    const set = openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    const card = within(library()).getByRole('button', { name: 'Caffeinated' })
    fireEvent.click(card)
    expect(card).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(library()).getByRole('button', { name: 'Save' }))
    expect(screen.queryByRole('dialog', { name: 'all chart themes' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'chart theme' })).toBeInTheDocument()
    const saved = set.mock.calls[0][1]
    expect(presetOf(saved)?.id).toBe('caffeinated')
  })

  it('lights Browse themes with the name of a theme picked there and not yet saved', () => {
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    fireEvent.click(within(library()).getByRole('button', { name: 'Caffeinated' }))
    const all = screen.getByRole('button', { name: 'Browse themes' })
    expect(all).toHaveAttribute('aria-pressed', 'true')
    expect(all).toHaveTextContent('Caffeinated')
  })

  it('saves on a press outside the dialog, and on Escape, and leaves the panel open', () => {
    for (const leave of [
      () => fireEvent.mouseDown(document.querySelector('.scrim')),
      () => fireEvent.keyDown(document, { key: 'Escape' }),
    ]) {
      const set = openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
      fireEvent.click(within(library()).getByRole('button', { name: 'Payout' }))
      leave()
      expect(screen.queryByRole('dialog', { name: 'all chart themes' })).toBeNull()
      expect(screen.getByRole('dialog', { name: 'chart theme' })).toBeInTheDocument()
      expect(presetOf(set.mock.calls[0][1])?.id).toBe('payout')
      cleanup()
    }
  })

  it('puts back on Cancel what the panel showed when Browse themes opened', () => {
    const set = vi.fn()
    const shelf = vi.fn()
    const preview = vi.fn()
    render(<ChartTheme coloursFor={() => ({ ...PRESETS[0] })} onColoursAt={set} onShelf={shelf} onPreview={preview} />)
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    // A pick in the panel before Browse themes opens stays a pick after its Cancel.
    fireEvent.click(screen.getByRole('button', { name: 'Mono' }))
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    fireEvent.click(within(library()).getByRole('button', { name: 'Payout' }))
    fireEvent.click(within(library()).getByRole('button', { name: 'Keep Caffeinated on the panel' }))
    const cancel = within(library()).getByRole('button', { name: 'Cancel' })
    const save = within(library()).getByRole('button', { name: 'Save' })
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(cancel)
    expect(screen.queryByRole('dialog', { name: 'all chart themes' })).toBeNull()
    expect(set).not.toHaveBeenCalled()
    expect(shelf).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Mono' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Caffeinated' })).toBeNull()
    expect(preview).toHaveBeenLastCalledWith({ 0: expect.objectContaining({ up: PRESETS[2].up }) })
  })

  it('copies a built-in theme\'s colour instead of changing it, and changes your own', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    openPanel()
    // Classic, a preset: the swatch copies and no grid opens.
    fireEvent.click(screen.getByRole('button', { name: /Copy Up colour/ }))
    expect(screen.queryByRole('group', { name: 'Up colour' })).toBeNull()
    expect(writeText).toHaveBeenCalledWith(PRESETS[0].up.toUpperCase())
    expect(await screen.findByText('Copied')).toBeInTheDocument()

    // A theme of your own, from the plus: the same swatch opens the grid.
    fireEvent.click(screen.getByRole('button', { name: 'New custom theme' }))
    fireEvent.click(screen.getByRole('button', { name: /^Up(?! Border)/ }))
    expect(screen.getByRole('group', { name: 'Up colour' })).toBeInTheDocument()
  })

  it('does not close the panel on a press inside the dialog', () => {
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Browse themes' }))
    fireEvent.mouseDown(within(library()).getByRole('button', { name: 'Payout' }))
    expect(screen.getByRole('dialog', { name: 'chart theme' })).toBeInTheDocument()
  })
})

describe('a light ground', () => {
  const white = { ...PRESETS[0], bg: '#ffffff' }

  it('is told from a dark one', () => {
    expect(isLight('#ffffff')).toBe(true)
    expect(isLight('#e5e3df')).toBe(true)
    expect(isLight('#0e1117')).toBe(false)
    expect(isLight('#1a1a1a')).toBe(false)
  })

  it('draws its words dark and its panels below the ground, not above it', () => {
    const p = fullPalette(white)
    expect(p).toMatchObject({ text: LIGHT_INK.text, dim: LIGHT_INK.dim, bright: LIGHT_INK.bright })
    for (const k of ['panel', 'panel2', 'line']) {
      expect(parseInt(p[k].slice(1, 3), 16)).toBeLessThan(255)
    }
    expect(fullPalette(PRESETS[0])).toMatchObject({ text: DARK_INK.text, bright: DARK_INK.bright })
  })

  it('draws the white marks dark while they are at their defaults, and a chosen one as chosen', () => {
    expect(fullPalette(white).entry).not.toBe(MARK_DEFAULTS.entry)
    expect(fullPalette(white).draw).not.toBe(MARK_DEFAULTS.draw)
    expect(fullPalette({ ...white, entry: '#ff00ff' }).entry).toBe('#ff00ff')
    expect(fullPalette(PRESETS[0]).entry).toBe(MARK_DEFAULTS.entry)
  })

  it('hands the inks to the stylesheet under the chart names', () => {
    const v = chartVars(fullPalette(white))
    expect(v).toMatchObject({ 'chart-text': LIGHT_INK.text, 'chart-accent': LIGHT_INK.accent })
  })
})

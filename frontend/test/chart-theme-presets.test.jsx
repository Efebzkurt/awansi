import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ChartTheme from '../src/features/chart/ChartTheme.jsx'
import { PRESETS, fullPalette, presetOf } from '../src/features/chart/lib/theme.js'

/**
 * Teal, Material and Blue, the palettes traders arrive having looked at,
 * offered beside the first three and kept as themselves once picked.
 */
describe('the trader presets', () => {
  afterEach(cleanup)

  it('offers six presets, the three new ones last', () => {
    expect(PRESETS.map((p) => p.name)).toEqual(['Classic', 'Vivid', 'Mono', 'Teal', 'Material', 'Blue'])
  })

  for (const id of ['teal', 'material', 'blue']) {
    it(`picks ${id}, saves it whole, and lights its own tile`, () => {
      const p = PRESETS.find((x) => x.id === id)
      const set = vi.fn()
      render(<ChartTheme coloursFor={() => ({ ...PRESETS[0] })} onColoursAt={set} />)
      fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
      const tile = screen.getByRole('button', { name: p.name })
      fireEvent.click(tile)
      expect(tile).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      const saved = set.mock.calls[0][1]
      expect(saved).toMatchObject({ up: p.up, down: p.down, bg: p.bg, upBorder: p.upBorder, downBorder: p.downBorder })
      // Recognised as itself, so the chart is drawn in its own panel shades.
      expect(presetOf(saved)?.id).toBe(id)
      if (p.panel) expect(fullPalette(saved)).toMatchObject({ panel: p.panel, panel2: p.panel2, line: p.line })
    })
  }

  it('writes every preset colour in lower case, so a preset recognises itself', () => {
    for (const p of PRESETS) {
      for (const [k, v] of Object.entries(p)) {
        if (k !== 'id' && k !== 'name') expect(v).toBe(v.toLowerCase())
      }
    }
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Entry, GroupEntry, colourRows } from '../src/features/chart/IndicatorRows.jsx'
import { CATALOGUE, DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'
import { SWATCHES } from '../src/features/chart/lib/palette.js'

/**
 * Every indicator's colour, in its own gear.
 *
 * Only the VWAPs had one there. The rest could be recoloured from the theme
 * panel on the rail and nowhere else, so the gear on an RSI row offered its
 * period and not the colour of the line it sets the period of.
 */

afterEach(cleanup)

const byKey = (k) => CATALOGUE.find((c) => c.key === k)
const PICK = SWATCHES[1][2]

describe('colourRows', () => {
  it('gives every indicator that has a colour a swatch, and names the second ones', () => {
    expect(colourRows('rsi')).toEqual([{ field: 'colour', label: 'Line', fallback: DEFAULT_INDICATORS.rsi.colour }])
    expect(colourRows('pdhl').map((r) => r.label)).toEqual(['High', 'Low'])
    expect(colourRows('ichi').map((r) => r.label)).toEqual(['Conversion', 'Base', 'Lagging'])
  })

  it('leaves out volume, drawn in the candles colours, and the VWAPs, which have their own', () => {
    expect(colourRows('vol')).toEqual([])
    expect(colourRows('vwap')).toEqual([])
    expect(colourRows('avwap')).toEqual([])
  })

  it('reaches every coloured indicator in the catalogue', () => {
    for (const c of CATALOGUE) {
      const d = DEFAULT_INDICATORS[c.key]
      if (!d?.colour || ['vol', 'vwap', 'avwap'].includes(c.key)) continue
      expect(colourRows(c.key).length, c.key).toBeGreaterThan(0)
    }
  })
})

function openGear(name) {
  fireEvent.click(screen.getByRole('button', { name: `${name} settings` }))
  return screen.getByRole('dialog', { name: `${name} settings` })
}

describe('the gear', () => {
  it('sets an RSI line colour', () => {
    const c = byKey('rsi')
    const set = vi.fn()
    render(<Entry c={c} v={{ ...DEFAULT_INDICATORS.rsi, on: true }} set={set} />)
    const menu = openGear(c.name)
    fireEvent.click(within(menu).getByText('Line'))
    fireEvent.click(within(menu).getByRole('button', { name: PICK }))
    expect(set).toHaveBeenCalledWith({ colour: PICK })
  })

  it('gives an indicator with nothing to type a gear for its colour', () => {
    const c = byKey('obv')
    render(<Entry c={c} v={{ ...DEFAULT_INDICATORS.obv }} set={() => {}} />)
    expect(within(openGear(c.name)).getByText('Line')).toBeTruthy()
  })

  it('puts the colour back with the rest on reset', () => {
    const c = byKey('rsi')
    const set = vi.fn()
    render(<Entry c={c} v={{ ...DEFAULT_INDICATORS.rsi, colour: PICK }} set={set} />)
    fireEvent.click(within(openGear(c.name)).getByText('Reset to Defaults'))
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ colour: DEFAULT_INDICATORS.rsi.colour }))
  })

  it('gives each of the three averages its own colour', () => {
    const c = CATALOGUE.find((x) => x.group)
    const set = vi.fn()
    const value = { ma1: DEFAULT_INDICATORS.ma1, ma2: DEFAULT_INDICATORS.ma2, ma3: DEFAULT_INDICATORS.ma3 }
    render(<GroupEntry c={c} value={value} set={set} />)
    const menu = openGear(c.name)
    const lines = within(menu).getAllByText('Line')
    expect(lines).toHaveLength(3)
    fireEvent.click(lines[1])
    fireEvent.click(within(menu).getByRole('button', { name: PICK }))
    expect(set).toHaveBeenCalledWith('ma2', { colour: PICK })
  })
})

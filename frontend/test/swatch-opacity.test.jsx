import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import Swatch from '../src/features/chart/Swatch.jsx'
import {
  alphaPercent, addCustomColour, customColours, hexToHsv, hsvToHex, parseTyped,
  resetCustomForTests, splitAlpha, withAlpha,
} from '../src/features/chart/lib/colour.js'
import { clean, fullPalette } from '../src/features/chart/lib/theme.js'
import { parseColour } from '../src/features/chart/engine/geometry.js'

/**
 * Opacity on every colour picker, and colours of your own beside the grid.
 *
 * A colour with an opacity is eight hex digits, #rrggbbaa. That form has to
 * survive every place a colour is read: the palette's own check, which used to
 * throw away anything that was not six digits, the borders and faded shades
 * derived from a candle colour, and the luminance read that picks tag ink.
 */

beforeEach(() => {
  localStorage.clear()
  resetCustomForTests()
})
afterEach(cleanup)

describe('colour with opacity', () => {
  it('writes six digits at full strength and eight below it', () => {
    expect(withAlpha('#66bb6a', 1)).toBe('#66bb6a')
    expect(withAlpha('#66bb6a', 0.5)).toBe('#66bb6a80')
    expect(withAlpha('#66bb6a80', 0)).toBe('#66bb6a00')
  })

  it('splits a colour from its opacity', () => {
    expect(splitAlpha('#66BB6A80')).toEqual({ hex: '#66bb6a', alpha: 128 / 255 })
    expect(splitAlpha('#66bb6a').alpha).toBe(1)
    expect(alphaPercent('#66bb6a80')).toBe(50)
  })

  it('goes round hue, saturation and value without drifting', () => {
    for (const c of ['#66bb6a', '#f7525f', '#0e1117', '#ffffff', '#000000', '#2196f3']) {
      expect(hsvToHex(hexToHsv(c))).toBe(c)
    }
  })

  it('reads a typed hex with or without the hash', () => {
    expect(parseTyped('FF9800')).toBe('#ff9800')
    expect(parseTyped(' #ff9800 ')).toBe('#ff9800')
    expect(parseTyped('#ff98')).toBeNull()
  })
})

describe('the palette with opacity', () => {
  it('keeps a see-through candle rather than dropping it', () => {
    expect(clean({ up: '#66bb6a80' }).up).toBe('#66bb6a80')
  })

  it('keeps the ground solid', () => {
    expect(clean({ bg: '#0e111780' }).bg).toBe('#0e1117')
  })

  it('carries a candle opacity into the shade a finished trade is drawn in', () => {
    const p = fullPalette({ up: '#66bb6a80' })
    expect(p.pastUp).toMatch(/rgba\(102, 187, 106, 0\.25\d?\)/)
  })

  it('reads the colour of an eight digit hex for tag ink', () => {
    expect(parseColour('#ffffff80')).toEqual([255, 255, 255])
  })
})

function Harness({ start = '#66bb6a', alpha }) {
  const [v, setV] = useState(start)
  return (
    <>
      <Swatch label="Up" hint="" value={v} onChange={setV} tip={() => ({})} alpha={alpha} />
      <output data-testid="v">{v}</output>
    </>
  )
}

const open = (c) => fireEvent.click(c.querySelector('.cp-line'))

describe('the swatch grid', () => {
  it('sets opacity from the slider and keeps it across a new pick', () => {
    const { container, getByTestId, getByLabelText } = render(<Harness />)
    open(container)
    fireEvent.change(getByLabelText('Up opacity'), { target: { value: '40' } })
    expect(getByTestId('v').textContent).toBe('#66bb6a66')
    fireEvent.click(getByLabelText('#2196f3'))
    expect(getByTestId('v').textContent).toBe('#2196f366')
  })

  it('offers no opacity where it is turned off', () => {
    const { container, queryByLabelText } = render(<Harness alpha={false} />)
    open(container)
    expect(queryByLabelText('Up opacity')).toBeNull()
  })

  it('adds a colour from the picker to the grid, and picks it', () => {
    const { container, getByTestId, getByLabelText, getByText } = render(<Harness />)
    open(container)
    fireEvent.click(getByLabelText('add a colour'))
    fireEvent.change(getByLabelText('hex'), { target: { value: '#123abc' } })
    fireEvent.click(getByText('OK'))
    expect(customColours()).toEqual(['#123abc'])
    expect(getByTestId('v').textContent).toBe('#123abc')
    // The grid stays open, with the new colour in it and marked.
    expect(container.querySelector('.cp-custom [aria-label="#123abc"]').className).toContain('on')
  })

  it('keeps nothing when the picker is cancelled', () => {
    const { container, getByTestId, getByLabelText, getByText } = render(<Harness />)
    open(container)
    fireEvent.click(getByLabelText('add a colour'))
    fireEvent.change(getByLabelText('hex'), { target: { value: '#123abc' } })
    fireEvent.click(getByText('Cancel'))
    expect(customColours()).toEqual([])
    expect(getByTestId('v').textContent).toBe('#66bb6a')
  })

  it('keeps one row of added colours, newest first, and takes no more', () => {
    for (let i = 0; i < 10; i++) addCustomColour(`#00000${i}`)
    expect(customColours()).toHaveLength(8)
    expect(customColours()[0]).toBe('#000007')
    // Nothing chosen is pushed out to make room.
    expect(customColours()).toContain('#000000')
    expect(addCustomColour('#abcdef')).toBe(false)
    // One already there still moves to the front.
    expect(addCustomColour('#000000')).toBe(true)
    expect(customColours()[0]).toBe('#000000')
  })

  it('stops offering the plus once eight are kept, and offers it again when one goes', () => {
    for (let i = 0; i < 8; i++) addCustomColour(`#00000${i}`)
    const { container, queryByLabelText, getByLabelText } = render(<Harness />)
    open(container)
    expect(queryByLabelText('add a colour')).toBeNull()
    fireEvent.click(getByLabelText('Remove colours'))
    fireEvent.click(getByLabelText('Remove #000003'))
    fireEvent.click(getByLabelText('Done removing colours'))
    expect(getByLabelText('add a colour')).toBeTruthy()
  })
})

// Added colours come out through the pen at the end of their row. It was a
// right-click, which a phone does not have and nobody found.
describe('removing an added colour', () => {
  it('no longer happens on a right-click', () => {
    addCustomColour('#123abc')
    const { container, getByLabelText } = render(<Harness />)
    open(container)
    fireEvent.contextMenu(getByLabelText('#123abc'))
    expect(customColours()).toEqual(['#123abc'])
  })

  it('removes the one pressed while the pen is lit, without picking it', () => {
    addCustomColour('#123abc')
    addCustomColour('#456def')
    const { container, getByTestId, getByLabelText, queryByLabelText } = render(<Harness />)
    open(container)
    const pen = getByLabelText('Remove colours')
    expect(pen.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(pen)
    // The plus is put away while the pen is lit.
    expect(queryByLabelText('add a colour')).toBeNull()
    fireEvent.click(getByLabelText('Remove #123abc'))
    expect(customColours()).toEqual(['#456def'])
    expect(getByTestId('v').textContent).toBe('#66bb6a')
    // Still lit, for the next one, and the grid still open.
    expect(getByLabelText('Remove #456def')).toBeTruthy()
  })

  it('puts the pen away once nothing is left, and offers none with nothing added', () => {
    addCustomColour('#123abc')
    const { container, getByLabelText, queryByLabelText } = render(<Harness />)
    open(container)
    fireEvent.click(getByLabelText('Remove colours'))
    fireEvent.click(getByLabelText('Remove #123abc'))
    expect(customColours()).toEqual([])
    expect(queryByLabelText('Remove colours')).toBeNull()
    expect(queryByLabelText('Done removing colours')).toBeNull()
    expect(getByLabelText('add a colour')).toBeTruthy()
  })

  it('lets Escape put the pen down before it closes the grid', () => {
    addCustomColour('#123abc')
    const { container, getByLabelText } = render(<Harness />)
    open(container)
    fireEvent.click(getByLabelText('Remove colours'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(getByLabelText('Remove colours').getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('.cp-grid')).not.toBeNull()
  })
})

// A colour somebody already has the code for, typed under the grid.
describe('the colour code under the grid', () => {
  it('shows the colour in use, and uses a typed code at the opacity already set', () => {
    const { container, getByTestId, getByLabelText } = render(<Harness start="#66bb6a80" />)
    open(container)
    const field = getByLabelText('Up colour code')
    expect(field.value).toBe('#66BB6A')
    fireEvent.change(field, { target: { value: '2196F3' } })
    expect(getByTestId('v').textContent).toBe('#2196f380')
    // Used, not kept among the added colours.
    expect(customColours()).toEqual([])
  })

  it('marks a code half typed and leaves the colour alone', () => {
    const { container, getByTestId, getByLabelText } = render(<Harness />)
    open(container)
    const field = getByLabelText('Up colour code')
    fireEvent.change(field, { target: { value: '#21f' } })
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(getByTestId('v').textContent).toBe('#66bb6a')
    // Enter does not close on a code that is not one.
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(container.querySelector('.cp-grid')).not.toBeNull()
    // Leaving the box puts the colour in use back.
    fireEvent.blur(field)
    expect(field.value).toBe('#66BB6A')
    expect(field.getAttribute('aria-invalid')).toBe('false')
  })

  it('closes the grid on Enter once the code is a colour', () => {
    const { container, getByTestId, getByLabelText } = render(<Harness />)
    open(container)
    const field = getByLabelText('Up colour code')
    fireEvent.change(field, { target: { value: '#ff9800' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(getByTestId('v').textContent).toBe('#ff9800')
    expect(container.querySelector('.cp-grid')).toBeNull()
  })
})

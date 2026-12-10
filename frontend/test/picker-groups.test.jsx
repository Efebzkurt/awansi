import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import Picker from '../src/shared/ui/Picker.jsx'

/**
 * A list whose options come in kinds: the chart's bar size is lengths of time
 * and lengths of price, each under its own heading, and the button says which
 * one the value came from.
 */
const OPTIONS = [
  { value: '5m', label: '5m', button: 'Time - 5m', group: 'time' },
  { value: '1h', label: '1h', button: 'Time - 1h', group: 'time' },
  { value: '400r', label: '$40', button: 'Range - $40', group: 'range' },
]

describe('a picker with groups', () => {
  afterEach(cleanup)

  it('heads each group, says the value on the button, and keeps rows short', () => {
    const c = render(
      <Picker
        label="Bar size"
        value="400r"
        onChange={() => {}}
        options={OPTIONS}
        groupLabels={{ time: 'Time', range: 'Range' }}
      />,
    ).container
    expect(c.querySelector('.pick-now')).toHaveTextContent('Range - $40')
    fireEvent.click(c.querySelector('.pick-btn'))
    const heads = [...c.querySelectorAll('.pick-head')].map((n) => n.textContent)
    expect(heads).toEqual(['Time', 'Range'])
    const rows = [...c.querySelectorAll('.pick-row')].map((n) => n.textContent)
    expect(rows).toEqual(['5m', '1h', '$40'])
  })

  it('rules groups off without a heading when none is given', () => {
    const c = render(<Picker label="x" value="5m" onChange={() => {}} options={OPTIONS} />).container
    fireEvent.click(c.querySelector('.pick-btn'))
    expect(c.querySelectorAll('.pick-head')).toHaveLength(0)
    expect(c.querySelectorAll('.pick-sep')).toHaveLength(1)
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import EntryStrip, { entryBoxEnd } from '../src/features/chart/overlays/EntryStrip.jsx'
import { PhoneContext } from '../src/shared/lib/phone.js'

// A plot 400px tall with a straight price-to-y, and a long planned at 300.
const plot = { x: 0, y: 0, w: 600, h: 400 }
const toY = (p) => 400 - p
const plan = { staged: true, pending: true, side: 'long', kind: 'limit', entry: 300 }

const onPhone = (ui) => render(<PhoneContext.Provider value>{ui}</PhoneContext.Provider>)

afterEach(cleanup)

// The phone draws no strip over a planned entry: its "drag the lines" sat
// over the lines themselves, and Send and Discard are in the bar under the
// chart.
describe('the strip on a planned entry', () => {
  it('is not drawn on a phone, still or while the entry is dragged', () => {
    for (const entryDrag of [null, 250]) {
      const { container } = onPhone(
        <EntryStrip position={plan} entryDrag={entryDrag} plot={plot} toY={toY} />,
      )
      expect(container.querySelector('.arm')).toBeNull()
      cleanup()
    }
  })
})

// On the desk the strip started from the left edge of the plot, which is where
// the entry's own box starts, and the two were drawn over each other at one
// height. It now starts where the box and the buttons beside it end, as the
// paint measured them.
describe('where the entry box ends', () => {
  it('is past the gear and the cross when there are both', () => {
    expect(entryBoxEnd({
      'entry-box': { x: 8, w: 100 },
      'entry-gear': { x: 111, w: 15 },
      entry: { x: 129, w: 15 },
    })).toBe(144)
  })

  it('is the box itself with nothing beside it', () => {
    expect(entryBoxEnd({ 'entry-box': { x: 8, w: 100 } })).toBe(108)
  })

  // A cross measured on one paint and a box gone off the chart on the next is
  // not a box to sit beside.
  it('is nothing without the box', () => {
    expect(entryBoxEnd({ entry: { x: 129, w: 15 } })).toBeNull()
    expect(entryBoxEnd({})).toBeNull()
  })
})

describe('the strip on a planned entry, on the desk', () => {
  // The box from 8 to 128, its cross from 131 to 146.
  const slots = {
    'entry-box': { x: 8, y: 92, w: 120, h: 15 },
    entry: { x: 131, y: 92, w: 15, h: 15 },
  }
  const strip = (position, boxEnd = entryBoxEnd(slots)) => render(
    <EntryStrip position={position} entryDrag={null} plot={plot} toY={toY} boxEnd={boxEnd} />,
  ).container.querySelector('.arm')

  it('starts to the right of the entry box and its cross', () => {
    expect(parseFloat(strip(plan).style.paddingLeft)).toBeGreaterThan(146)
  })

  // Placed anywhere before the box is measured, it is placed on top of it.
  it('waits for the box to be measured', () => {
    expect(strip(plan, null)).toBeNull()
  })

  it('says what sends a limit plan and leaves Escape out', () => {
    const text = strip(plan).textContent
    expect(text).toContain('right click send')
    expect(text).not.toContain('Esc')
  })

  it('names the key of its side for a market plan and leaves Escape out', () => {
    for (const [side, key] of [['long', 'W'], ['short', 'S']]) {
      const text = strip({ ...plan, kind: 'market', side }).textContent
      expect(text).toContain(`${key} send`)
      expect(text).not.toContain('Esc')
      cleanup()
    }
  })

  // A market plan has a target and a stop to arrange as much as a limit one.
  it('says the lines can be dragged on either kind of plan', () => {
    for (const kind of ['limit', 'market']) {
      expect(strip({ ...plan, kind }).textContent).toContain('drag the lines')
      cleanup()
    }
  })

  it('still draws the strip while armed with nothing staged', () => {
    const { container } = render(
      <EntryStrip
        arm={{ mode: 'limit' }} position={null} cursor={{ y: 100 }}
        toPrice={(y) => 400 - y} plot={plot} toY={toY}
      />,
    )
    expect(container.querySelector('.arm-limit')).not.toBeNull()
  })
})

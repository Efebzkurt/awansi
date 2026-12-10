import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ChartColours from '../src/features/chart/ChartColours.jsx'
import { MARKS, MARK_DEFAULTS } from '../src/features/chart/lib/theme.js'

/**
 * The way back out of a colour, on the dialog that sets the marks.
 *
 * It used to appear only once a mark had been moved off its default, which put
 * the control that undoes a change somewhere nobody could see it at the moment
 * they were deciding whether to make one. It is on the dialog whatever state
 * the colours are in, like the rail panel's own reset.
 */
function open(colours = {}) {
  const onColours = vi.fn()
  render(
    <ChartColours colours={colours} onColours={onColours} onClose={() => {}} />,
  )
  return onColours
}

afterEach(cleanup)

const resetBtn = () => screen.getByRole('button', { name: 'Reset to defaults' })

describe('the chart colours dialog', () => {
  it('offers the way back with nothing yet changed', () => {
    open({})
    expect(resetBtn()).toBeInTheDocument()
  })

  it('offers it with a mark moved off its default', () => {
    open({ bid: '#ff00ff' })
    expect(resetBtn()).toBeInTheDocument()
  })

  // Save is the white keep button every dialog has, with Cancel on its left.
  // The way back is an icon in the head, left of the close cross, rather than
  // a button at the foot.
  it('ends with Cancel and a white Save, and resets from an icon beside the close', () => {
    open({})
    const save = screen.getByRole('button', { name: 'Save' })
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(save.classList.contains('dlg-primary')).toBe(true)
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const reset = resetBtn()
    const close = screen.getByRole('button', { name: 'close' })
    expect(reset.closest('.dlg-head')).not.toBeNull()
    expect(reset.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('Reset to Defaults')).toBeNull()
  })

  it('clears every mark rather than writing the current defaults in', () => {
    const onColours = open({ bid: '#ff00ff' })
    fireEvent.click(resetBtn())

    const patch = onColours.mock.calls[0][0]
    expect(Object.keys(patch).sort()).toEqual([...MARKS].sort())
    // Cleared, not set: an absent mark falls through to whatever the version
    // ships as, so a colour that changes later reaches the people who pressed
    // this as well as everyone else.
    for (const k of MARKS) {
      expect(patch[k]).toBeUndefined()
      expect(patch[k]).not.toBe(MARK_DEFAULTS[k])
    }
  })
})

// The way every chart panel works: a colour shows as it is picked, and every
// way out keeps it but Cancel, which puts the marks back as they were opened.
describe('closing the chart colours dialog', () => {
  // Held the way the rail holds it, so a change reaches the dialog.
  function held(start) {
    const onColours = vi.fn()
    const onClose = vi.fn()
    const ui = (c) => <ChartColours colours={c} onColours={onColours} onClose={onClose} />
    const view = render(ui(start))
    view.rerender(ui({ ...start, bid: '#ff00ff', cross: '#00ff00' }))
    onColours.mockClear()
    return { onColours, onClose }
  }

  it('puts back what the marks were on Cancel, a mark with no colour going back to none', () => {
    const { onColours, onClose } = held({ ask: '#123456' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    const patch = onColours.mock.lastCall[0]
    expect(patch.ask).toBe('#123456')
    expect('bid' in patch && patch.bid === undefined).toBe(true)
    expect(patch.cross).toBeUndefined()
    expect(onClose).toHaveBeenCalled()
  })

  for (const [how, leave] of [
    ['Save', () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))],
    ['a click outside', () => fireEvent.mouseDown(document.querySelector('.scrim'))],
    ['the cross', () => fireEvent.click(screen.getByRole('button', { name: 'close' }))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ]) {
    it(`keeps the change on ${how}`, () => {
      const { onColours, onClose } = held({})
      leave()
      expect(onColours).not.toHaveBeenCalled()
      expect(onClose).toHaveBeenCalled()
    })
  }

  it('has nothing to save until a colour changes', () => {
    open({})
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import WidgetFrame from '../src/shared/ui/WidgetFrame.jsx'

/**
 * Every widget's tab: its name, full screen, close where it may be closed, and
 * the handle it is dragged by, which a press on one of its controls is not.
 */
describe('a widget frame', () => {
  afterEach(cleanup)

  it('names the widget and goes full screen from its tab', () => {
    const onFull = vi.fn()
    render(<WidgetFrame id="book" title="Order book" onFull={onFull}>rows</WidgetFrame>)
    expect(screen.getByText('Order book')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Order book full screen' }))
    expect(onFull).toHaveBeenCalledTimes(1)
  })

  it('offers no close for a widget that cannot be closed', () => {
    render(<WidgetFrame id="chart" title="Chart" onFull={() => {}} onClose={null}>c</WidgetFrame>)
    expect(screen.queryByRole('button', { name: /close/ })).toBeNull()
  })

  it('closes a widget that can be', () => {
    const onClose = vi.fn()
    render(<WidgetFrame id="book" title="Order book" onClose={onClose}>rows</WidgetFrame>)
    fireEvent.click(screen.getByRole('button', { name: 'close the order book' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('offers no close while it fills the screen, only the way back', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <WidgetFrame id="book" title="Order book" full onFull={() => {}} onClose={onClose}>rows</WidgetFrame>,
    )
    expect(screen.queryByRole('button', { name: 'close the order book' })).toBeNull()
    expect(screen.getByRole('button', { name: 'leave full screen' })).toBeTruthy()
    rerender(<WidgetFrame id="book" title="Order book" onFull={() => {}} onClose={onClose}>rows</WidgetFrame>)
    expect(screen.getByRole('button', { name: 'close the order book' })).toBeTruthy()
  })

  it('is grabbed by its tab, but not through one of its controls', () => {
    const onGrab = vi.fn()
    render(
      <WidgetFrame id="book" title="Order book" onGrab={onGrab} onFull={() => {}}
        actions={<button>dom</button>}>rows</WidgetFrame>,
    )
    fireEvent.pointerDown(screen.getByText('Order book'), { button: 0 })
    expect(onGrab).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'dom' }), { button: 0 })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Order book full screen' }), { button: 0 })
    fireEvent.pointerDown(screen.getByText('Order book'), { button: 2 })
    expect(onGrab).toHaveBeenCalledTimes(1)
  })

  // The chart's theme panel, its layout menu and the colour grids open from
  // controls on the tab and are drawn inside it, fixed over the page. A press
  // on one of them anywhere but a button, the panel's ground, the colour
  // square, the hue strip, reached the tab and carried the chart off.
  it('is not grabbed through a panel or menu that opened from its tab', () => {
    const onGrab = vi.fn()
    render(
      <WidgetFrame id="chart" title="Chart" onGrab={onGrab} onFull={() => {}}
        actions={(
          <>
            <div role="dialog" aria-label="chart theme"><div className="cp-sv">square</div></div>
            <div className="pop-surface"><span>menu row</span></div>
          </>
        )}>c</WidgetFrame>,
    )
    fireEvent.pointerDown(screen.getByText('square'), { button: 0 })
    fireEvent.pointerDown(screen.getByRole('dialog'), { button: 0 })
    fireEvent.pointerDown(screen.getByText('menu row'), { button: 0 })
    expect(onGrab).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByText('Chart'), { button: 0 })
    expect(onGrab).toHaveBeenCalledTimes(1)
  })

  // A press on a full screen widget's tab carried it off across the dock.
  it('is not grabbed while it fills the screen', () => {
    const onGrab = vi.fn()
    const { container } = render(
      <WidgetFrame id="book" title="Order book" full onGrab={onGrab} onFull={() => {}}>rows</WidgetFrame>,
    )
    fireEvent.pointerDown(screen.getByText('Order book'), { button: 0 })
    expect(onGrab).not.toHaveBeenCalled()
    expect(container.querySelector('.wf-tab').classList.contains('grabbable')).toBe(false)
  })

  // A narrow funding widget read "Funding & op..." in its tab.
  it('shows its short name once the full one would be cut off, and the full one again when wide', () => {
    let frameW = 200
    let resize = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb) { resize = cb }
      observe() {}
      disconnect() {}
    })
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({ width: frameW, height: 300, top: 0, left: 0, right: frameW, bottom: 300 }))
    // The full name needs 170px of tab and has 130 at a 200px frame.
    const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function () {
      return this.textContent === 'Funding & open interest' ? 170 : 90
    })
    const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => frameW - 70)
    try {
      render(<WidgetFrame id="funding" title="Funding & open interest" brief="Funding & OI">x</WidgetFrame>)
      expect(screen.getByText('Funding & OI')).toBeTruthy()
      // The section keeps its full name for a screen reader.
      expect(screen.getByRole('region', { name: 'Funding & open interest' })).toBeTruthy()
      frameW = 239
      act(() => resize())
      expect(screen.getByText('Funding & OI')).toBeTruthy()
      frameW = 240
      act(() => resize())
      expect(screen.getByText('Funding & open interest')).toBeTruthy()
    } finally {
      rect.mockRestore(); sw.mockRestore(); cw.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})

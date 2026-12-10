import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import DockColumn from '../src/app/dock/DockColumn.jsx'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// Two widgets in one column, one under the other: each its share of the
// height, and the strip between them dragged to share it differently.
describe('a column of widgets', () => {
  const column = (onSizes = vi.fn()) => render(
    <DockColumn lead="book" width={300} minWidth={232} sizes={[0.75, 0.25]} onSizes={onSizes}>
      <section key="book" className="wf" data-widget="book">book</section>
      <section key="trades" className="wf" data-widget="trades">trades</section>
    </DockColumn>,
  ).container

  it('draws each widget at its share of the height, a strip between each two', () => {
    const c = column()
    const col = c.querySelector('.dock-col')
    expect(col.dataset.widget).toBe('book')
    expect(col.style.width).toBe('300px')
    expect(col.style.minWidth).toBe('232px')
    const cells = [...c.querySelectorAll('.dock-cell')]
    expect(cells.map((el) => el.style.flexGrow)).toEqual(['0.75', '0.25'])
    expect(c.querySelectorAll('.row-grip')).toHaveLength(1)
  })

  it('shares the height by the strip dragged, once, when it is let go', () => {
    const onSizes = vi.fn()
    const c = column(onSizes)
    const [top, bottom] = c.querySelectorAll('.dock-cell')
    // 450 over 150, as the shares above lay a 600 pixel column out.
    vi.spyOn(top, 'getBoundingClientRect').mockReturnValue({ height: 450 })
    vi.spyOn(bottom, 'getBoundingClientRect').mockReturnValue({ height: 150 })
    fireEvent.mouseDown(c.querySelector('.row-grip'), { button: 0, clientY: 450 })
    fireEvent.mouseMove(document, { clientY: 300 })
    expect(onSizes).not.toHaveBeenCalled()
    expect(top.style.flexGrow).toBe('300')
    fireEvent.mouseUp(document)
    expect(onSizes).toHaveBeenCalledWith([0.5, 0.5])
  })

  it('keeps each widget at least its tab and a few rows tall', () => {
    const onSizes = vi.fn()
    const c = column(onSizes)
    const [top, bottom] = c.querySelectorAll('.dock-cell')
    vi.spyOn(top, 'getBoundingClientRect').mockReturnValue({ height: 450 })
    vi.spyOn(bottom, 'getBoundingClientRect').mockReturnValue({ height: 150 })
    fireEvent.mouseDown(c.querySelector('.row-grip'), { button: 0, clientY: 450 })
    fireEvent.mouseMove(document, { clientY: 1000 })
    fireEvent.mouseUp(document)
    expect(onSizes).toHaveBeenCalledWith([480 / 600, 120 / 600])
  })
})

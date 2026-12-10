import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ChartTheme from '../src/features/chart/ChartTheme.jsx'
import DrawTools from '../src/features/chart/DrawTools.jsx'
import { PRESETS } from '../src/features/chart/lib/theme.js'

/**
 * Every colour on a chart opens from one button on the chart widget's tab: the
 * candles and the ground on the Chart tab, what is drawn on top of the chart on
 * Indicators & Levels. The rail used to keep the second in a panel of its own,
 * which set the chart pressed last and said nowhere which one that was.
 */
const COLOURS = { ...PRESETS[0] }
const IND = { ma1: { on: true, kind: 'ema', period: 21, colour: '#f0b90b', width: 1.5 } }

describe('the chart theme', () => {
  afterEach(cleanup)

  const theme = (over = {}) => render(
    <ChartTheme coloursFor={() => COLOURS} onColoursAt={() => {}} {...over} />,
  )

  it('opens the candles and the ground from its own button', () => {
    const set = vi.fn()
    theme({ onColoursAt: set })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    const panel = screen.getByRole('dialog', { name: 'chart theme' })
    for (const name of ['Up', 'Up Border', 'Down', 'Down Border', 'Background']) {
      expect(panel).toHaveTextContent(name)
    }
    // One chart: no choosing which.
    expect(panel.querySelector('.cp-target')).toBeNull()
    // No reset: the shipped theme is its preset.
    expect(screen.queryByRole('button', { name: /Reset/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Vivid' }))
    // A draft until it is applied.
    expect(set).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(set).toHaveBeenCalledWith([0], expect.objectContaining({ up: PRESETS[1].up, bg: PRESETS[1].bg }))
  })

  it('sets the chart pressed last, another chart, or all of them, and outlines them', () => {
    const set = vi.fn()
    const target = vi.fn()
    theme({ count: 2, activeSlot: 1, onColoursAt: set, onTarget: target })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(target).toHaveBeenLastCalledWith([1])
    expect(screen.getByRole('button', { name: 'Chart 2' })).toHaveAttribute('aria-pressed', 'true')

    const reset = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Vivid' }))
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    }
    reset()
    expect(set).toHaveBeenLastCalledWith([1], expect.any(Object))

    fireEvent.click(screen.getByRole('button', { name: 'Chart 1' }))
    expect(target).toHaveBeenLastCalledWith([0])
    reset()
    expect(set).toHaveBeenLastCalledWith([0], expect.any(Object))

    fireEvent.click(screen.getByRole('button', { name: 'All charts' }))
    expect(target).toHaveBeenLastCalledWith([0, 1])
    set.mockClear()
    reset()
    // Each chart keeps a whole palette of its own, so each is saved apart.
    expect(set.mock.calls.map((c) => c[0])).toEqual([[0], [1]])

    // Closing takes the outline away.
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(target).toHaveBeenLastCalledWith(null)
  })

  it('keeps the theme when it is closed without Save, and previews the draft meanwhile', () => {
    const set = vi.fn()
    const preview = vi.fn()
    theme({ onColoursAt: set, onPreview: preview })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    fireEvent.click(screen.getByRole('button', { name: 'Vivid' }))
    expect(preview).toHaveBeenLastCalledWith({ 0: expect.objectContaining({ up: PRESETS[1].up }) })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(set).toHaveBeenCalledWith([0], expect.objectContaining({ up: PRESETS[1].up, bg: PRESETS[1].bg }))
    expect(preview).toHaveBeenLastCalledWith(null)
  })

  // The bug: a theme picked, then a press on the chart to see it, and the
  // press closed the panel and took the theme with it.
  it('keeps the theme when the chart is pressed, which closes the panel', () => {
    const set = vi.fn()
    theme({ onColoursAt: set })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    fireEvent.click(screen.getByRole('button', { name: 'Vivid' }))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(set).toHaveBeenCalledWith([0], expect.objectContaining({ up: PRESETS[1].up, bg: PRESETS[1].bg }))
  })

  it('throws the draft away on Cancel, left of Save, and puts the charts back', () => {
    const set = vi.fn()
    const preview = vi.fn()
    const shelf = vi.fn()
    theme({ onColoursAt: set, onPreview: preview, onShelf: shelf })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mono' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Vivid' }))
    expect(preview).toHaveBeenLastCalledWith({ 0: expect.objectContaining({ up: PRESETS[2].up }) })
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    const save = screen.getByRole('button', { name: 'Save' })
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(cancel)
    expect(set).not.toHaveBeenCalled()
    expect(shelf).not.toHaveBeenCalled()
    expect(preview).toHaveBeenLastCalledWith(null)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the draft on Escape too, and closes', () => {
    const set = vi.fn()
    const preview = vi.fn()
    theme({ onColoursAt: set, onPreview: preview })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mono' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(set).toHaveBeenCalledWith([0], expect.objectContaining({ up: PRESETS[2].up }))
    expect(preview).toHaveBeenLastCalledWith(null)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('adds custom themes from the plus, up to six, kept on Save', () => {
    const customs = vi.fn()
    theme({ onCustoms: customs })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(screen.queryByRole('button', { name: /Custom/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'New custom theme' }))
    expect(screen.getByRole('button', { name: 'Custom 1' })).toHaveAttribute('aria-pressed', 'true')
    expect(customs).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(customs).toHaveBeenCalledWith([expect.objectContaining({ up: COLOURS.up, bg: COLOURS.bg })])
  })

  it('offers no plus once six are kept, and keeps a new one closed without Save', () => {
    const five = PRESETS.slice(0, 5).map((t) => ({ up: t.up, down: t.down, bg: t.bg, upBorder: t.upBorder, downBorder: t.downBorder }))
    theme({ customs: five })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(screen.getByRole('button', { name: 'New custom theme' })).toBeInTheDocument()
    cleanup()

    const six = [...five, five[0]]
    theme({ customs: six })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(screen.getByRole('button', { name: 'Custom 6' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New custom theme' })).toBeNull()
    cleanup()

    const customs = vi.fn()
    theme({ onCustoms: customs })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    fireEvent.click(screen.getByRole('button', { name: 'New custom theme' }))
    // Closed by its own button, without Save.
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(customs).toHaveBeenCalledWith([expect.objectContaining({ up: COLOURS.up })])
  })

  it('asks to sign in rather than opening, when the account may not theme', () => {
    const locked = vi.fn()
    theme({ canTheme: false, onLocked: locked })
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    expect(locked).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the rail', () => {
  afterEach(cleanup)

  it('has no colour panel of its own any more', () => {
    render(
      <DrawTools
        tool="cursor" onTool={() => {}} magnet={false} onMagnet={() => {}}
        visible onVisible={() => {}} count={0} onClear={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Indicator and level colours' })).toBeNull()
  })
})

// What was the rail's panel, on the theme panel's second tab, setting the
// chart picked at the panel's head.
describe('the indicators and levels tab', () => {
  afterEach(cleanup)

  const OTHER = { ma1: { ...IND.ma1, colour: '#123456' }, bb: { on: true, period: 20, colour: '#aaaaaa' } }
  const NONE = { ma1: { ...IND.ma1, on: false } }

  function themed(over = {}) {
    const at = vi.fn()
    const back = vi.fn()
    const set = vi.fn()
    const sets = over.sets || [IND]
    const ui = (s) => (
      <ChartTheme
        coloursFor={() => COLOURS} onColoursAt={set}
        indicatorsFor={(i) => s[i] ?? null} onIndicatorAt={at} onIndicatorsAt={back}
        count={sets.length} {...over}
      />
    )
    const view = render(ui(sets))
    fireEvent.click(screen.getByRole('button', { name: 'Chart theme' }))
    fireEvent.click(screen.getByRole('button', { name: 'Indicators & Levels' }))
    return { at, back, set, rerender: (s) => view.rerender(ui(s)) }
  }
  const panel = () => screen.queryByRole('dialog', { name: 'chart theme' })

  it('lists the indicators on the chart and none of the candles', () => {
    themed()
    expect(panel()).toHaveTextContent('EMA 21')
    expect(panel()).not.toHaveTextContent('Up Border')
    expect(panel().querySelector('.cp-presets')).toBeNull()
    expect(screen.getByRole('button', { name: 'Lines & Tags' })).toBeTruthy()
    // The way back, as an icon in the heading.
    expect(screen.getByRole('button', { name: 'Reset to defaults' }).closest('.cp-head')).not.toBeNull()
  })

  it('sets the chart picked at the head, not only the one pressed last', () => {
    const { at } = themed({ sets: [IND, OTHER], activeSlot: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'Chart 2' }))
    // Chart 2's own indicators, its colour rather than chart 1's.
    expect(panel()).toHaveTextContent('Bollinger 20')
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))
    expect(new Set(at.mock.calls.map((c) => c[0]))).toEqual(new Set([1]))
  })

  it('with every chart picked, recolours each chart that has the indicator on', () => {
    const { at } = themed({ sets: [IND, NONE, OTHER], activeSlot: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'All charts' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))
    const ma = at.mock.calls.filter((c) => c[1] === 'ma1').map((c) => c[0])
    // Chart 2 has the average switched off; its colour is reset all the same,
    // since a colour kept for an indicator that is off comes back with it.
    expect(ma.sort()).toEqual([0, 1, 2])
    expect(at.mock.calls.filter((c) => c[1] === 'bb').map((c) => c[0])).toEqual([2])
  })

  it('says so when there is nothing on the chart', () => {
    themed({ sets: [NONE] })
    expect(panel()).toHaveTextContent('No indicators on this chart.')
    expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull()
  })

  // The way every chart panel works: a colour shows as it is picked, and
  // every way out keeps it but Cancel, which puts the indicators back.
  it('puts the indicators back on Cancel', () => {
    const { back, rerender } = themed()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    rerender([{ ma1: { ...IND.ma1, colour: '#ff00ff' } }])
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(back).toHaveBeenCalledWith(0, IND)
    expect(panel()).toBeNull()
  })

  for (const [how, leave] of [
    ['Save', () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))],
    ['a press outside', () => fireEvent.mouseDown(document.body)],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ]) {
    it(`keeps the indicators on ${how}`, () => {
      const { back, rerender } = themed()
      rerender([{ ma1: { ...IND.ma1, colour: '#ff00ff' } }])
      leave()
      expect(back).not.toHaveBeenCalled()
    })
  }

  // The marks are part of the palette, so they wait for Save with the candles.
  it('keeps a mark changed in Lines & Tags with the palette, on Save', () => {
    const { set } = themed()
    fireEvent.click(screen.getByRole('button', { name: 'Lines & Tags' }))
    // The dialog's reset clears every mark, which is a change to the draft.
    const dialogs = screen.getAllByRole('dialog')
    const marks = dialogs.find((d) => d !== panel())
    fireEvent.click(marks.querySelector('.dlg-head').querySelector('[aria-label="Reset to defaults"]'))
    fireEvent.click(marks.querySelector('[aria-label="close"]'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(set).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(set).toHaveBeenCalledWith([0], expect.objectContaining({ up: COLOURS.up }))
  })
})

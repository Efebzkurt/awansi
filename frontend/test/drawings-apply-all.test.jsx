/**
 * One drawing's new look offered to the pair's other drawings of its tool.
 *
 * Before this, making every horizontal thick was a dozen panels.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { useDrawings } from '../src/features/chart/lib/useDrawings.js'
import LineSettings from '../src/features/chart/LineSettings.jsx'
import { restyled } from '../src/features/chart/lib/drawings.js'

const h = (id, extra = {}) => ({ id, tool: 'hline', a: { t: 1, p: 100 }, b: { t: 1, p: 100 }, ...extra })
const trend = (id, extra = {}) => ({ id, tool: 'trend', a: { t: 1, p: 100 }, b: { t: 2, p: 110 }, ...extra })

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const press = (key, mods = {}) => {
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })) })
}

describe('applying one drawing\'s look to the rest', () => {
  const seeded = () => {
    const { result } = renderHook(() => useDrawings())
    act(() => {
      result.current.addDrawing('BTC', h('a'), 0, 'time')
      result.current.addDrawing('BTC', h('b', { colour: '#f00' }), 1, 'time')
      result.current.addDrawing('BTC', h('c'), 2, 'range')
      result.current.addDrawing('BTC', trend('t'), 0, 'time')
      result.current.addDrawing('ETH', h('e'), 0, 'time')
    })
    return result
  }
  const all = (r, sym = 'BTC') => r.current.drawingsBySym[sym]

  it('reaches every drawing of the tool on the pair, every chart and kind, and only the fields changed', () => {
    const r = seeded()
    const thick = { ...all(r)[0], width: 3.5 }
    expect(r.current.othersLike('BTC', thick, ['width'])).toBe(2)
    act(() => r.current.restyleAll('BTC', thick, ['width']))
    const [a, b, c, t] = all(r)
    expect([a.width, b.width, c.width]).toEqual([3.5, 3.5, 3.5])
    // Its colour, set on purpose, is not what was applied.
    expect(b.colour).toBe('#f00')
    expect(t.width).toBeUndefined()
    expect(all(r, 'ETH')[0].width).toBeUndefined()
    expect(r.current.othersLike('BTC', thick, ['width'])).toBe(0)
  })

  it('is one step for Ctrl+Z', () => {
    const r = seeded()
    const before = all(r)
    act(() => r.current.restyleAll('BTC', { ...before[0], width: 3.5 }, ['width']))
    press('z', { ctrlKey: true })
    expect(all(r)).toEqual(before)
  })
})

describe('the settings panel', () => {
  it('offers the new look once kept, and not on Cancel or a price alone', () => {
    const onRestyled = vi.fn()
    const d = h('a')
    const panel = (now) => (
      <LineSettings target={{ kind: 'drawing', id: 'a' }} drawings={[now]} onRestyled={onRestyled} onClose={() => {}} />
    )
    const { rerender, unmount } = render(panel(d))
    rerender(panel({ ...d, width: 3.5 }))
    fireEvent.click(screen.getByText('Save'))
    expect(onRestyled).toHaveBeenCalledWith({ ...d, width: 3.5 }, ['width'])
    unmount()

    onRestyled.mockClear()
    const two = render(panel(d))
    two.rerender(panel({ ...d, width: 3.5 }))
    fireEvent.click(screen.getByText('Cancel'))
    two.unmount()

    const three = render(panel(d))
    three.rerender(panel({ ...d, a: { t: 1, p: 120 }, b: { t: 1, p: 120 } }))
    fireEvent.click(screen.getByText('Save'))
    expect(onRestyled).not.toHaveBeenCalled()
  })

  it('names the fields that changed', () => {
    expect(restyled(h('a'), h('a', { colour: '#fff', priceTag: false }))).toEqual(['colour', 'priceTag'])
  })
})

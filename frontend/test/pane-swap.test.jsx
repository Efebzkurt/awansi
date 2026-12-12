import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'

import { slotsSwapped } from '../src/features/chart/lib/paneprefs.js'
import { drawingSlotsSwapped, slotsSwappedIn } from '../src/features/chart/lib/drawings.js'
import { usePaneSwap } from '../src/features/chart/lib/paneswap.js'
import { usePaneLayout } from '../src/app/hooks/usePaneLayout.js'

// A chart carried by its own bar onto another chart's bar trades places with
// it, and takes what is set on it along: its indicators, colours, hidden
// levels and the drawings kept to it are stored by place in the row.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('what is set on each chart goes with it', () => {
  it('swaps two places, and leaves the rest alone', () => {
    const by = { 0: 'rsi', 1: 'vwap', 2: 'ema' }
    expect(slotsSwapped(by, 0, 1)).toEqual({ 0: 'vwap', 1: 'rsi', 2: 'ema' })
    // A chart with nothing set leaves its new place empty.
    expect(slotsSwapped({ 0: 'rsi' }, 0, 2)).toEqual({ 2: 'rsi' })
    expect(slotsSwapped(by, 1, 1)).toBe(by)
  })

  it('moves a drawing kept to either chart, and one taken off either', () => {
    const kept = { id: 'a', slot: 0 }
    const off = { id: 'b', offSlots: [1, 3] }
    const shared = { id: 'c' }
    expect(drawingSlotsSwapped(kept, 0, 1)).toEqual({ id: 'a', slot: 1 })
    expect(drawingSlotsSwapped(off, 0, 1)).toEqual({ id: 'b', offSlots: [0, 3] })
    expect(drawingSlotsSwapped(shared, 0, 1)).toBe(shared)
    const bySym = { BTCUSDC: [kept, shared] }
    expect(slotsSwappedIn(bySym, 0, 1).BTCUSDC[0].slot).toBe(1)
    expect(slotsSwappedIn({ BTCUSDC: [shared] }, 0, 1).BTCUSDC[0]).toBe(shared)
  })

  it('swaps the two charts in the row and says which places traded', () => {
    let panes = [{ id: 'p1', symbol: 'BTCUSDC' }, { id: 'p2', symbol: 'ETHUSDC' }, { id: 'p3', symbol: 'SOLUSDC' }]
    const onSwapped = vi.fn()
    const { result } = renderHook(() => usePaneLayout({
      panes, setPanes: (next) => { panes = next }, setLayoutId: () => {}, setActiveId: () => {},
      shelvedPanes: { current: [] }, instBySym: {}, market: { get: () => ({}) }, account: {}, onSwapped,
    }))
    act(() => result.current.swapPanes('p3', 'p1'))
    expect(panes.map((p) => p.id)).toEqual(['p3', 'p2', 'p1'])
    expect(onSwapped).toHaveBeenCalledWith(2, 0)
  })
})

// Two bars, each with a button, as the grid draws them.
function Bars({ onSwap }) {
  const swap = usePaneSwap({ enabled: true, onSwap })
  return ['a', 'b'].map((id) => (
    <div key={id} data-pane-head={id} data-testid={`bar-${id}`} onPointerDown={swap.press(id)}>
      <button type="button">menu {id}</button>
      {swap.carry?.over === id && <span>drop on {id}</span>}
    </div>
  ))
}

const moveTo = (x, y) => act(() => {
  window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y }))
})
const letGo = () => act(() => { window.dispatchEvent(new MouseEvent('pointerup')) })

describe('carrying a chart by its bar', () => {
  function setup() {
    const onSwap = vi.fn()
    render(<Bars onSwap={onSwap} />)
    // jsdom lays nothing out: the bar under the pointer is b past x 100.
    document.elementFromPoint = (x) => screen.getByTestId(x > 100 ? 'bar-b' : 'bar-a')
    return onSwap
  }

  it('trades places with the bar it is let go on, and marks that bar on the way', () => {
    const onSwap = setup()
    fireEvent.pointerDown(screen.getByTestId('bar-a'), { button: 0, clientX: 10, clientY: 10 })
    moveTo(200, 12)
    expect(screen.getByText('drop on b')).toBeTruthy()
    letGo()
    expect(onSwap).toHaveBeenCalledWith('a', 'b')
  })

  it('is a press, not a carry, until it has travelled a few pixels', () => {
    const onSwap = setup()
    fireEvent.pointerDown(screen.getByTestId('bar-a'), { button: 0, clientX: 10, clientY: 10 })
    moveTo(12, 11)
    letGo()
    expect(onSwap).not.toHaveBeenCalled()
  })

  it('leaves a press on the bar\'s own buttons to them', () => {
    const onSwap = setup()
    fireEvent.pointerDown(screen.getByText('menu a'), { button: 0, clientX: 10, clientY: 10 })
    moveTo(200, 12)
    letGo()
    expect(onSwap).not.toHaveBeenCalled()
  })

  it('moves nothing when let go on its own bar, or after Escape', () => {
    const onSwap = setup()
    fireEvent.pointerDown(screen.getByTestId('bar-a'), { button: 0, clientX: 10, clientY: 10 })
    moveTo(50, 40)
    letGo()
    fireEvent.pointerDown(screen.getByTestId('bar-a'), { button: 0, clientX: 10, clientY: 10 })
    moveTo(200, 12)
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    letGo()
    expect(onSwap).not.toHaveBeenCalled()
  })
})

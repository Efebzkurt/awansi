import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import Watchlist from '../src/features/watchlist/Watchlist.jsx'
import { dropIndex, moveItem, shiftOf } from '../src/shared/lib/reorder.js'

// The watchlist's order is the user's: in edit mode a row is carried to where
// it should be, by pressing and moving it with a mouse, by holding and moving
// it with a finger, or by Alt and an arrow on the keyboard.

const ROW_H = 32
const SYMBOLS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA']
const rows = SYMBOLS.map((b) => ({ symbol: b, base: b, quote: 'USDC', name: '' }))

describe('the order maths', () => {
  it('takes an item out and puts it back in elsewhere', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    const same = ['a', 'b']
    expect(moveItem(same, 1, 1)).toBe(same)
  })

  it('lands a carried row in whichever row its middle is over', () => {
    const slots = [0, 1, 2, 3, 4].map((i) => ({ top: i * ROW_H, height: ROW_H }))
    expect(dropIndex(slots, 4, 0)).toBe(4)
    expect(dropIndex(slots, 4, -ROW_H * 3)).toBe(1)
    // Short of the next row, still where it was; half a row on, swapped.
    expect(dropIndex(slots, 0, ROW_H / 2 - 1)).toBe(0)
    expect(dropIndex(slots, 0, ROW_H / 2 + 1)).toBe(1)
  })

  it('steps the passed rows aside by the carried row', () => {
    // Fourth carried up to second: second and third step down.
    expect([0, 1, 2, 3, 4].map((i) => shiftOf(i, 3, 1, ROW_H))).toEqual([0, ROW_H, ROW_H, 0, 0])
    // Carried down: the ones it passes step up.
    expect([0, 1, 2, 3, 4].map((i) => shiftOf(i, 0, 2, ROW_H))).toEqual([0, -ROW_H, -ROW_H, 0, 0])
  })
})

describe('carrying a watchlist row', () => {
  let rect
  beforeEach(() => {
    // jsdom lays nothing out, so every row is given the box it would have:
    // stacked, ROW_H tall, in a list tall enough to hold them all.
    rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      if (this.hasAttribute?.('data-reorder-row')) {
        const i = Array.from(this.parentNode.querySelectorAll('[data-reorder-row]')).indexOf(this)
        return { top: i * ROW_H, bottom: (i + 1) * ROW_H, height: ROW_H, left: 0, right: 300, width: 300 }
      }
      return { top: -100, bottom: 1000, height: 1100, left: 0, right: 300, width: 300 }
    })
  })
  afterEach(() => {
    cleanup()
    rect.mockRestore()
    vi.useRealTimers()
  })

  const open = (onChange) => {
    const c = render(
      <Watchlist rows={rows} tickers={{}} instruments={{}} current=""
        venue="hyperliquid" onPick={() => {}} onChange={onChange} onClose={() => {}} />,
    ).container
    fireEvent.click(screen.getByLabelText('edit the list'))
    return Array.from(c.querySelectorAll('.watch-row'))
  }

  it('moves the fifth row to second with a mouse', () => {
    const onChange = vi.fn()
    const rowEls = open(onChange)
    const y = 4 * ROW_H + 10
    fireEvent.pointerDown(rowEls[4], { pointerType: 'mouse', button: 0, clientX: 50, clientY: y })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: y - 10 }) })
    // Carried up three rows: its middle is now above the second row's.
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: y - 3 * ROW_H }) })
    expect(rowEls[4]).toHaveClass('reorder-carried')
    act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 50, clientY: y - 3 * ROW_H }) })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].map((r) => r.symbol)).toEqual(['BTC', 'DOGE', 'ETH', 'SOL', 'XRP', 'ADA'])
  })

  it('puts it back where it was on Escape', () => {
    const onChange = vi.fn()
    const rowEls = open(onChange)
    fireEvent.pointerDown(rowEls[4], { pointerType: 'mouse', button: 0, clientX: 50, clientY: 140 })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: 40 }) })
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }) })
    act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 50, clientY: 40 }) })
    expect(onChange).not.toHaveBeenCalled()
    expect(rowEls[4]).not.toHaveClass('reorder-carried')
  })

  it('leaves a finger that moves straight away to scroll the list', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const rowEls = open(onChange)
    fireEvent.pointerDown(rowEls[4], { pointerType: 'touch', clientX: 50, clientY: 140 })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'touch', clientX: 50, clientY: 100 }) })
    act(() => { vi.advanceTimersByTime(500) })
    act(() => { fireEvent.pointerUp(window, { pointerType: 'touch', clientX: 50, clientY: 40 }) })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('carries a row a finger has held still', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const rowEls = open(onChange)
    fireEvent.pointerDown(rowEls[1], { pointerType: 'touch', clientX: 50, clientY: 40 })
    act(() => { vi.advanceTimersByTime(350) })
    expect(rowEls[1]).toHaveClass('reorder-carried')
    act(() => { fireEvent.pointerMove(window, { pointerType: 'touch', clientX: 50, clientY: 40 + 2 * ROW_H + 2 }) })
    act(() => { fireEvent.pointerUp(window, { pointerType: 'touch', clientX: 50, clientY: 40 + 2 * ROW_H + 2 }) })
    expect(onChange.mock.calls[0][0].map((r) => r.symbol)).toEqual(['BTC', 'SOL', 'XRP', 'ETH', 'DOGE', 'ADA'])
  })

  it('does not carry anything out of edit mode', () => {
    const onChange = vi.fn()
    const c = render(
      <Watchlist rows={rows} tickers={{}} instruments={{}} current=""
        venue="hyperliquid" onPick={() => {}} onChange={onChange} onClose={() => {}} />,
    ).container
    const rowEls = c.querySelectorAll('.watch-row')
    fireEvent.pointerDown(rowEls[4], { pointerType: 'mouse', button: 0, clientX: 50, clientY: 140 })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: 40 }) })
    act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 50, clientY: 40 }) })
    expect(onChange).not.toHaveBeenCalled()
    expect(c.querySelector('.reorder-carried')).toBeNull()
  })

  it('moves a row one place with Alt and an arrow', () => {
    const onChange = vi.fn()
    const rowEls = open(onChange)
    fireEvent.keyDown(rowEls[2].querySelector('.watch-go'), { key: 'ArrowUp', altKey: true })
    expect(onChange.mock.calls[0][0].map((r) => r.symbol)).toEqual(['BTC', 'SOL', 'ETH', 'XRP', 'DOGE', 'ADA'])
    // Already first: nowhere further up to go.
    fireEvent.keyDown(rowEls[0].querySelector('.watch-go'), { key: 'ArrowUp', altKey: true })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('does not chart a row clicked while editing', () => {
    const onPick = vi.fn()
    const c = render(
      <Watchlist rows={rows} tickers={{}} instruments={{}} current=""
        venue="hyperliquid" onPick={onPick} onChange={() => {}} onClose={() => {}} />,
    ).container
    fireEvent.click(screen.getByLabelText('edit the list'))
    fireEvent.click(c.querySelectorAll('.watch-go')[1])
    expect(onPick).not.toHaveBeenCalled()
  })
})

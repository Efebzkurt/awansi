/**
 * Escape with a drawing tool in the hand puts it down and claims the press.
 *
 * A Fibonacci picked from the rail on a full screen chart, not yet pressed on
 * the chart: Escape went back to the cursor and left full screen on the same
 * press, since nothing claimed it and useFullscreen takes the press nobody
 * wanted (2026-12-07).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useToolKeys } from '../src/features/ticket/hotkeys.js'

afterEach(cleanup)

const escape = () => {
  const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  window.dispatchEvent(e)
  return e
}

describe('Escape with a tool in the hand', () => {
  it('puts the tool down and claims the press, so full screen stays', () => {
    const setTool = vi.fn()
    renderHook(() => useToolKeys(setTool, 'fib'))
    let e
    act(() => { e = escape() })
    expect(setTool).toHaveBeenCalledWith('cursor')
    expect(e.defaultPrevented).toBe(true)
  })

  it('leaves the press for the rest with the cursor in hand', () => {
    const setTool = vi.fn()
    renderHook(() => useToolKeys(setTool, 'cursor'))
    let e
    act(() => { e = escape() })
    expect(e.defaultPrevented).toBe(false)
  })
})

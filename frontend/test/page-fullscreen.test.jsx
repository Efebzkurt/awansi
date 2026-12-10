/**
 * A button at the top left that does what F11 does: the whole terminal on the
 * whole screen, and back.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { usePageFullscreen } from '../src/app/hooks/useFullscreen.js'
import { overlayRoot } from '../src/shared/lib/overlay.js'

const shown = (el) => {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el })
  act(() => { document.dispatchEvent(new Event('fullscreenchange')) })
}

afterEach(() => {
  cleanup()
  delete document.fullscreenElement
  delete document.fullscreenEnabled
  delete document.exitFullscreen
  delete document.documentElement.requestFullscreen
})

describe('the page full screen button', () => {
  it('hands the browser the whole page, and leaves again', () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true })
    const ask = vi.fn(() => Promise.resolve())
    const leave = vi.fn(() => Promise.resolve())
    document.documentElement.requestFullscreen = ask
    document.exitFullscreen = leave
    const { result } = renderHook(() => usePageFullscreen())
    expect(result.current.can).toBe(true)
    expect(result.current.on).toBe(false)

    act(() => result.current.toggle())
    expect(ask).toHaveBeenCalledTimes(1)
    shown(document.documentElement)
    expect(result.current.on).toBe(true)

    act(() => result.current.toggle())
    expect(leave).toHaveBeenCalledTimes(1)
    // Escape, without the button.
    shown(null)
    expect(result.current.on).toBe(false)
  })

  it('is not offered where the browser will not do it', () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false })
    const { result } = renderHook(() => usePageFullscreen())
    expect(result.current.can).toBe(false)
  })

  it('leaves dialogs and toasts on the body, where its font and colours are', () => {
    shown(document.documentElement)
    expect(overlayRoot()).toBe(document.body)
    const widget = document.createElement('section')
    shown(widget)
    expect(overlayRoot()).toBe(widget)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useFullscreen } from '../src/app/hooks/useFullscreen.js'
import { useArmedEntry } from '../src/features/ticket/hotkeys.js'

// On a full screen chart with an order staged, the browser's own Escape left
// full screen first and only the second press threw the order away. The order
// goes first now, and full screen only on a press nothing else wanted.

const escape = () => {
  const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  window.dispatchEvent(e)
  return e
}
const settle = () => new Promise((r) => setTimeout(r, 5))

let fsEl = null
function fakeFullscreen() {
  const el = document.createElement('div')
  document.body.appendChild(el)
  el.requestFullscreen = vi.fn(() => { fsEl = el; return Promise.resolve() })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl })
  const exit = vi.fn(() => { fsEl = null; return Promise.resolve() })
  document.exitFullscreen = exit
  const lock = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'keyboard', { configurable: true, value: { lock } })
  return { el, exit, lock }
}

afterEach(() => {
  fsEl = null
  delete document.fullscreenElement
  delete document.exitFullscreen
  delete navigator.keyboard
})

describe('Escape on a full screen widget', () => {
  it('takes the key from the browser while full screen lasts', async () => {
    const { el, lock } = fakeFullscreen()
    const { result } = renderHook(() => useFullscreen())
    result.current.frameRef('chart')(el)
    await act(async () => { result.current.toggleWidget('chart'); await settle() })
    expect(result.current.full).toBe('chart')
    expect(lock).toHaveBeenCalledWith(['Escape'])
  })

  it('throws the staged order away first, and leaves full screen on the next press', async () => {
    const { el, exit } = fakeFullscreen()
    let staged = true
    const discard = () => { const had = staged; staged = false; return had }
    const { result } = renderHook(() => ({ fs: useFullscreen(), arm: useArmedEntry(vi.fn(), true, discard) }))
    result.current.fs.frameRef('chart')(el)
    await act(async () => { result.current.fs.toggleWidget('chart'); await settle() })

    await act(async () => { escape(); await settle() })
    expect(staged).toBe(false)
    expect(exit).not.toHaveBeenCalled()

    await act(async () => { escape(); await settle() })
    expect(exit).toHaveBeenCalledTimes(1)
  })

  // The chart's full screen is the row, so the ticket beside it comes along.
  // The flag has to follow the box the browser was handed, not the chart's own
  // frame, or it would drop the moment full screen began.
  it('fills the screen with the host it is given, and lets go when the browser does', async () => {
    const { el: host } = fakeFullscreen()
    const frame = document.createElement('section')
    frame.requestFullscreen = vi.fn(() => Promise.resolve())
    const { result } = renderHook(() => useFullscreen())
    result.current.frameRef('chart')(frame)
    await act(async () => { result.current.toggleWidget('chart', host); await settle() })
    expect(host.requestFullscreen).toHaveBeenCalledTimes(1)
    expect(frame.requestFullscreen).not.toHaveBeenCalled()

    await act(async () => { document.dispatchEvent(new Event('fullscreenchange')); await settle() })
    expect(result.current.full).toBe('chart')

    await act(async () => { fsEl = null; document.dispatchEvent(new Event('fullscreenchange')); await settle() })
    expect(result.current.full).toBe(null)
  })
})

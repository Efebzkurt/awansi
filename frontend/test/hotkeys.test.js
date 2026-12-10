import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { typingLetters, useArmedEntry } from '../src/features/ticket/hotkeys.js'

// A field on the page, focused, with a key pressed into it, which is the only
// way to ask these guards anything: they read the event's target.
function press(el, key) {
  document.body.appendChild(el)
  el.focus()
  const e = new KeyboardEvent('keydown', { key, bubbles: true })
  el.dispatchEvent(e)
  return e
}

function input(attrs = {}) {
  const el = document.createElement('input')
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}

describe('typingLetters', () => {
  it('stands down for a box that takes text', () => {
    expect(typingLetters({ target: input({ type: 'text' }) })).toBe(true)
    expect(typingLetters({ target: document.createElement('textarea') })).toBe(true)
  })

  it('lets a letter through a box that takes only digits', () => {
    expect(typingLetters({ target: input({ inputmode: 'decimal' }) })).toBe(false)
    expect(typingLetters({ target: input({ inputmode: 'numeric' }) })).toBe(false)
    expect(typingLetters({ target: input({ type: 'number' }) })).toBe(false)
    expect(typingLetters({ target: input({ type: 'range' }) })).toBe(false)
  })

  it('stands down inside a dialog, numeric or not', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const el = input({ inputmode: 'numeric' })
    dialog.appendChild(el)
    expect(typingLetters({ target: el })).toBe(true)
  })

  it('says nothing about a key that landed on no field at all', () => {
    expect(typingLetters({ target: document.createElement('canvas') })).toBe(false)
  })
})

describe('useArmedEntry', () => {
  it('arms from the size box, which is where the hand already is', () => {
    const { result } = renderHook(() => useArmedEntry(vi.fn()))
    // The size field: USDT, digits only. Typed into, still focused, and then L.
    const size = input({ inputmode: 'decimal' })
    act(() => { press(size, 'l') })
    expect(result.current.arm).toEqual({ mode: 'limit', sticky: false })
  })

  it('disarms on Escape while focus sits in a text box', () => {
    // Armed from the chart, then focus left in a field that takes text: the
    // market search, say. Escape still puts the arm down, at once, rather
    // than waiting for a click somewhere else to hand the keyboard back.
    const onEscape = vi.fn()
    const { result } = renderHook(() => useArmedEntry(vi.fn(), true, onEscape))
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' })) })
    expect(result.current.arm).not.toBe(null)
    const search = input({ type: 'text' })
    act(() => { press(search, 'Escape') })
    expect(result.current.arm).toBe(null)
    expect(onEscape).toHaveBeenCalled()
    search.remove()
  })

  it('does not arm from a box a letter belongs in', () => {
    const { result } = renderHook(() => useArmedEntry(vi.fn()))
    const picker = input({ type: 'text' })
    act(() => { press(picker, 'l') })
    expect(result.current.arm).toBe(null)
  })
})

// A market order staged from the right-click menu arms nothing, and its strip
// says S sends it. The key has to, or the plan cannot be sent at all.
describe('side keys on a staged market order', () => {
  it('send it with nothing armed', () => {
    const onFire = vi.fn()
    renderHook(() => useArmedEntry(onFire, true, undefined, { current: true }))
    act(() => { press(document.createElement('div'), 's') })
    expect(onFire).toHaveBeenCalledWith('short', 'market', undefined)
  })

  it('stay dead with no plan and nothing armed', () => {
    const onFire = vi.fn()
    renderHook(() => useArmedEntry(onFire, true, undefined, { current: false }))
    act(() => { press(document.createElement('div'), 's') })
    expect(onFire).not.toHaveBeenCalled()
  })
})

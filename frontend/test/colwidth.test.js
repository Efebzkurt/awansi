import { afterEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useColumnWidth } from '../src/shared/lib/colwidth.js'

// The ticket's ceiling came down from 420 to 300. A ticket dragged out to 420
// under the old one came back at 180, its starting width, as if the reader had
// never touched it. It comes back at the new ceiling now.

const KEY = 'test.colwidth'
const spec = { key: KEY, min: 180, max: 300, initial: 180 }
const widthWith = (stored) => {
  if (stored != null) localStorage.setItem(KEY, stored)
  return renderHook(() => useColumnWidth(spec)).result.current[0]
}

afterEach(() => localStorage.removeItem(KEY))

describe('a remembered column width', () => {
  it('keeps a width inside the bounds', () => {
    expect(widthWith('240')).toBe(240)
  })

  it('brings a width saved over the ceiling down to it', () => {
    expect(widthWith('420')).toBe(300)
  })

  it('brings a width saved under the floor up to it', () => {
    expect(widthWith('120')).toBe(180)
  })

  it('starts at the initial width with nothing saved, or nonsense', () => {
    expect(widthWith(null)).toBe(180)
    expect(widthWith('wide')).toBe(180)
  })

  // A widget the row has squeezed under its kept width is drawn narrower than
  // it is kept. A drag from the kept width spent its first stretch on the
  // difference, and the edge sat still under the pointer.
  it('starts a drag from the width drawn', () => {
    localStorage.setItem(KEY, '300')
    const { result } = renderHook(() => useColumnWidth(spec))
    const move = (x) => document.dispatchEvent(new MouseEvent('mousemove', { clientX: x }))
    act(() => { result.current[1]({ clientX: 500, preventDefault() {} }, 200) })
    act(() => { move(480) })
    expect(result.current[0]).toBe(220)
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })
  })
})

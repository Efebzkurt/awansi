import { describe, it, expect } from 'vitest'
import { putToast, toastId } from '../src/features/account/useToasts.js'

describe('one act, one toast', () => {
  // Moving a stop said "Sending to the Exchange" and then the answer, in two
  // boxes, and three quick drags stacked six of them. With a key, each says
  // what is happening now in the same box.
  it('replaces a toast with the same key in place, on top', () => {
    const working = { key: 'levels:hl:BTCUSDC', kind: 'working', title: 'Moving Stop' }
    const id = toastId(working)
    let list = putToast([], working, id, 1)
    list = putToast(list, { kind: 'ok', title: 'Fill' }, 'x', 2)
    list = putToast(list, { ...working, kind: 'ok', title: 'Stop Moved' }, id, 3)
    expect(list.map((t) => t.title)).toEqual(['Stop Moved', 'Fill'])
    expect(list[0].at).toBe(3)
  })

  it('still stacks toasts without a key', () => {
    const a = toastId({ title: 'A' }, 1)
    const b = toastId({ title: 'B' }, 1)
    expect(a).not.toBe(b)
    const list = putToast(putToast([], { title: 'A' }, a), { title: 'B' }, b)
    expect(list.map((t) => t.title)).toEqual(['B', 'A'])
  })
})

/**
 * Resizing a fib by its borders.
 *
 * The handles are two dots on the faint swing line, so a fib could only be
 * resized by finding one of them. The 0 line, the 1 line and the left edge are
 * the shape's outline, and taking hold of any of them moves the one half of the
 * one anchor that border is drawn from.
 */
import { describe, expect, it } from 'vitest'
import { edgeAt, handleAt, setAnchor } from '../src/features/chart/lib/drawings.js'

// A chart 400 wide and 200 tall, one pixel per unit of time and price, with
// price counted downward the way a screen does.
const map = {
  x: (t) => t,
  y: (p) => 200 - p,
  plot: { x: 0, y: 0, w: 400, h: 200 },
}

const at = (t, p) => ({ t, p })
// From a low at t=100 to a high at t=200: the 0 line is at y=150, the 1 line at
// y=50, and the levels run from x=100 to the right edge.
const fib = { id: 'f', tool: 'fib', a: at(100, 50), b: at(200, 150) }

describe('the borders of a fib', () => {
  it('are its 0 line and its 1 line, anywhere along them', () => {
    expect(edgeAt(fib, 300, 150, map)).toEqual({ which: 'a', axis: 'p' })
    expect(edgeAt(fib, 390, 52, map)).toEqual({ which: 'b', axis: 'p' })
  })

  it('and its left edge, which is the earlier anchor\'s time', () => {
    expect(edgeAt(fib, 102, 100, map)).toEqual({ which: 'a', axis: 't' })
    const flipped = { ...fib, a: at(200, 50), b: at(100, 150) }
    expect(edgeAt(flipped, 102, 100, map)).toEqual({ which: 'b', axis: 't' })
  })

  it('are not the levels between them, or the space left of the fib', () => {
    expect(edgeAt(fib, 300, 100, map)).toBe(null)
    expect(edgeAt(fib, 60, 150, map)).toBe(null)
  })

  it('belong to a fib only', () => {
    expect(edgeAt({ ...fib, tool: 'rect' }, 300, 150, map)).toBe(null)
  })

  it('are all there is to take hold of: the dots at the swing\'s ends are gone', () => {
    expect(handleAt(fib, 100, 150, map)).toBe(null)
    expect(handleAt(fib, 200, 50, map)).toBe(null)
    // A press on the 0 line right where the dot was resizes, as it did.
    expect(edgeAt(fib, 100, 150, map)).toEqual({ which: 'a', axis: 'p' })
  })
})

describe('dragging a border', () => {
  it('moves only the half of the anchor that border is', () => {
    const taller = setAnchor(fib, 'b', at(330, 180), 'p')
    expect(taller.b).toEqual(at(200, 180))
    expect(taller.a).toEqual(fib.a)
    const wider = setAnchor(fib, 'a', at(40, 90), 't')
    expect(wider.a).toEqual(at(40, 50))
  })

  it('leaves a handle moving the whole anchor, as it did', () => {
    expect(setAnchor(fib, 'b', at(330, 180)).b).toEqual(at(330, 180))
  })
})

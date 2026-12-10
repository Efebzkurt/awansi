import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { seamGap, stepFor, useDockPlacement } from '../src/app/dock/useDockPlacement.js'

// Two widgets trade places once the carried one is dragged halfway across the
// other, and the trade does not undo itself: just past the line, the next
// look at the row (now in the new order) leaves it where it is.
describe('a carried widget stepping along the row', () => {
  const chart = { left: 0, right: 1000 }
  const book = { left: 1000, right: 1300 }

  it('goes past a narrow neighbour once its edge is past that one\'s middle', () => {
    // The chart's right edge, 150px along, is not yet past the book's middle.
    expect(stepFor(['chart', 'book'], [chart, book], 'chart', 150)).toBeNull()
    // At 160 it is, by more than the margin, and the chart goes after it.
    expect(stepFor(['chart', 'book'], [chart, book], 'chart', 160)).toBe(2)
  })

  it('stays put once it has stepped, rather than stepping back', () => {
    // The row redrawn: the book on the left, the chart's place after it, the
    // chart still where the pointer holds it.
    const bookL = { left: 0, right: 300 }
    const chartR = { left: 300, right: 1300 }
    expect(stepFor(['book', 'chart'], [bookL, chartR], 'chart', 160)).toBeNull()
    // Back past the book's middle by the margin, and it steps back.
    expect(stepFor(['book', 'chart'], [bookL, chartR], 'chart', 140)).toBe(0)
  })
})

// A row of two widgets, the chart then the book, laid out by hand: jsdom has
// no layout, so each frame says where it is.
function row() {
  const dock = document.createElement('div')
  dock.getBoundingClientRect = () => ({ left: 0, right: 1600, top: 0, bottom: 600 })
  for (const [id, left, right] of [['chart', 0, 1300], ['book', 1300, 1600]]) {
    const f = document.createElement('section')
    f.className = 'wf'
    f.dataset.widget = id
    f.getBoundingClientRect = () => ({ left, right, top: 0, bottom: 600 })
    dock.appendChild(f)
  }
  document.body.appendChild(dock)
  return dock
}

const fire = (type, x, y, extra = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, ...extra })
  window.dispatchEvent(e)
  return e
}

afterEach(() => { cleanup(); document.body.innerHTML = '' })

describe('carrying a widget along the row', () => {
  // A quick flick sends the move and the release before React has drawn the
  // move. The release still has to know the drag started, or the widget stays
  // where it was and the press reads as a click on the tab.
  it('lands a widget dragged and dropped in one quick flick', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startMove('book', { clientX: 1400, clientY: 20 }))
    act(() => {
      fire('pointermove', 100, 300)
      fire('pointerup', 100, 300)
    })
    expect(setDock).toHaveBeenCalledTimes(1)
    expect(setDock.mock.calls[0][0](['chart', 'book'])).toEqual(['book', 'chart'])
    expect(result.current.session).toBeNull()
  })

  // The widget moves while it is carried, not when it is let go: the row takes
  // its new order as soon as the pointer is over another gap, with the button
  // still down.
  it('moves the widget along the row while it is still held', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book'], setDock }))
    act(() => result.current.startMove('book', { clientX: 1400, clientY: 20 }))
    act(() => { fire('pointermove', 100, 300) })
    expect(setDock).toHaveBeenCalledTimes(1)
    expect(setDock.mock.calls[0][0](['chart', 'book'])).toEqual(['book', 'chart'])
    expect(result.current.session?.started).toBe(true)
    // Letting go only ends it: the row is already in its new order.
    act(() => { fire('pointerup', 100, 300) })
    expect(setDock).toHaveBeenCalledTimes(1)
    expect(result.current.session).toBeNull()
  })

  // Escape puts a moved widget back, so the row returns to the order it had
  // before the drag, not the last order it passed through.
  it('puts the row back the way it was when a move is put down with Escape', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book'], setDock }))
    act(() => result.current.startMove('book', { clientX: 1400, clientY: 20 }))
    act(() => { fire('pointermove', 100, 300) })
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(setDock).toHaveBeenLastCalledWith(['chart', 'book'])
    expect(result.current.session).toBeNull()
  })

  // The widget itself is what moves: it follows the pointer, held at the
  // point it was picked up by, and the place it left is drawn empty.
  it('carries the widget itself under the pointer and leaves its place empty', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book'], setDock }))
    act(() => result.current.startMove('book', { clientX: 1400, clientY: 20 }))
    act(() => { fire('pointermove', 1450, 60) })
    const book = dockRef.current.lastChild
    expect(book.hasAttribute('data-carried')).toBe(true)
    expect(book.style.transform).toBe('translate(50px, 40px)')
    expect(result.current.session.slot).toMatchObject({ left: 1300, top: 0 })
    expect(setDock).not.toHaveBeenCalled()
  })

  it('treats a press on the tab that does not travel as a press', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startMove('book', { clientX: 1400, clientY: 20 }))
    act(() => {
      fire('pointermove', 1402, 21)
      fire('pointerup', 1402, 21)
    })
    expect(setDock).not.toHaveBeenCalled()
  })

  // The click that places a new widget belongs to the terminal: whatever is
  // under the pointer, a chart included, never hears it.
  it('places a new widget where it is clicked, and keeps the click from what is under it', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const under = vi.fn()
    dockRef.current.firstChild.addEventListener('pointerdown', under)
    dockRef.current.firstChild.addEventListener('click', under)
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('watchlist', { clientX: 900, clientY: 300 }))
    act(() => {
      const target = dockRef.current.firstChild
      target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 1500, clientY: 40 }))
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 1500, clientY: 40 }))
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 1500, clientY: 40 }))
    })
    expect(under).not.toHaveBeenCalled()
    expect(setDock.mock.calls[0][0](['chart', 'book'])).toEqual(['chart', 'book', 'watchlist'])
  })

  // Signed out, the desk is not the reader's to arrange: a drag that gets
  // going is put down and the sign-in offered, and a new widget never lifts.
  it('offers the sign-in instead of moving or adding a widget while signed out', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const onLocked = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock, locked: true, onLocked }))
    act(() => result.current.startMove('book', { clientX: 1400, clientY: 20 }))
    act(() => {
      fire('pointermove', 100, 300)
      fire('pointerup', 100, 300)
    })
    act(() => result.current.startAdd('watchlist', { clientX: 900, clientY: 300 }))
    expect(onLocked).toHaveBeenCalledTimes(2)
    expect(setDock).not.toHaveBeenCalled()
    expect(result.current.session).toBeNull()
  })

  it('puts a carried widget down on Escape', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('watchlist', { clientX: 900, clientY: 300 }))
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(result.current.session).toBeNull()
    expect(setDock).not.toHaveBeenCalled()
  })
})

// The chart, the book and the trades, laid out by hand, 600 tall.
function row3() {
  const dock = document.createElement('div')
  dock.getBoundingClientRect = () => ({ left: 0, right: 1600, top: 0, bottom: 600 })
  for (const [id, left, right] of [['chart', 0, 1000], ['book', 1000, 1300], ['trades', 1300, 1600]]) {
    const f = document.createElement('section')
    f.className = 'wf'
    f.dataset.widget = id
    f.getBoundingClientRect = () => ({ left, right, top: 0, bottom: 600 })
    dock.appendChild(f)
  }
  document.body.appendChild(dock)
  return dock
}

// Two widgets share a column, one under the other, when one is carried down
// into the other: along the top of the row, where the tabs are, a carried
// widget still trades places, and below it, over a widget that can share a
// column, it goes above that one over its upper half and below it over its
// lower half.
describe('putting widgets one under another', () => {
  it('puts the carried widget below the one it is let go over, in its lower half', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book', 'trades'], setDock }))
    act(() => result.current.startMove('trades', { clientX: 1400, clientY: 16 }))
    act(() => { fire('pointermove', 1150, 450) })
    // Over the book's lower half: it says so, the half outlined, and the row holds still.
    expect(result.current.session.stack).toMatchObject({ id: 'book', where: 'below', rect: { top: 300, height: 300 } })
    expect(setDock).not.toHaveBeenCalled()
    act(() => { fire('pointerup', 1150, 450) })
    expect(setDock).toHaveBeenCalledTimes(1)
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades']))
      .toEqual(['chart', { stack: ['book', 'trades'], sizes: [0.5, 0.5] }])
  })

  it('puts it above in the upper half', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book', 'trades'], setDock }))
    act(() => result.current.startMove('trades', { clientX: 1400, clientY: 16 }))
    act(() => { fire('pointermove', 1150, 150) })
    expect(result.current.session.stack).toMatchObject({ id: 'book', where: 'above', rect: { top: 0, height: 300 } })
    act(() => { fire('pointerup', 1150, 150) })
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades']))
      .toEqual(['chart', { stack: ['trades', 'book'], sizes: [0.5, 0.5] }])
  })

  it('trades places along the top of the row rather than joining a column', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book', 'trades'], setDock }))
    act(() => result.current.startMove('trades', { clientX: 1400, clientY: 16 }))
    act(() => { fire('pointermove', 1150, 30) })
    expect(result.current.session.stack).toBeNull()
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades'])).toEqual(['chart', 'trades', 'book'])
  })

  it('never puts anything in the chart', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book', 'trades'], setDock }))
    act(() => result.current.startMove('trades', { clientX: 1400, clientY: 16 }))
    act(() => { fire('pointermove', 500, 300) })
    expect(result.current.session.stack).toBeNull()
  })

  it('puts a new widget in the column clicked, and with no room for a column only there', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('funding', { clientX: 900, clientY: 300 }, { stackOnly: true }))
    // Along the top there is no gap to offer it.
    act(() => { fire('pointermove', 1290, 40) })
    expect(result.current.session.gap).toBeNull()
    act(() => { fire('pointerdown', 1290, 40, { button: 0 }) })
    expect(setDock).not.toHaveBeenCalled()

    act(() => result.current.startAdd('funding', { clientX: 900, clientY: 300 }, { stackOnly: true }))
    act(() => { fire('pointerdown', 1150, 450, { button: 0 }) })
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades']))
      .toEqual(['chart', { stack: ['book', 'funding'], sizes: [0.5, 0.5] }, 'trades'])
  })

  // A widget picked up from a column leaves it as soon as it is dragged. Let
  // go at once, as a quick flick does, it stays out where there is room for
  // it as a column, and goes back into the column where there is not.
  it('lets a widget out of its column, and keeps it out only where it fits', () => {
    const docked = ['chart', { stack: ['book', 'trades'], sizes: [0.5, 0.5] }]
    const pull = (room) => {
      const dockRef = { current: row3() }
      Object.defineProperty(dockRef.current, 'clientWidth', { value: room })
      const setDock = vi.fn()
      const { result } = renderHook(() => useDockPlacement({ dockRef, dock: docked, setDock }))
      act(() => result.current.startMove('trades', { clientX: 1080, clientY: 316 }, { detach: true }))
      act(() => { fire('pointermove', 1200, 20) })
      expect(setDock.mock.calls[0][0](docked)).toEqual(['chart', 'book', 'trades'])
      act(() => { fire('pointerup', 1200, 20) })
      cleanup(); document.body.innerHTML = ''
      return setDock
    }
    // The chart, the book and the trades at their floors: 480, 232 and 220.
    expect(pull(2000)).toHaveBeenCalledTimes(1)
    expect(pull(800)).toHaveBeenLastCalledWith(docked)
  })
})

// A seam is a place of its own: in the row, the gap between two columns; in a
// column, between the two widgets either side of it.
describe('aiming at the seams between widgets', () => {
  // The chart, a 28px seam, the book, a 28px seam, the trades.
  function seamed() {
    const dock = document.createElement('div')
    dock.getBoundingClientRect = () => ({ left: 0, right: 1600, top: 0, bottom: 600 })
    for (const [id, left, right] of [['chart', 0, 972], ['book', 1000, 1272], ['trades', 1300, 1600]]) {
      const f = document.createElement('section')
      f.className = 'wf'
      f.dataset.widget = id
      f.getBoundingClientRect = () => ({ left, right, top: 0, bottom: 600 })
      dock.appendChild(f)
    }
    document.body.appendChild(dock)
    return dock
  }

  it('reads the gap off the seam under the pointer, leaving the carried widget out', () => {
    const m = {
      ids: ['chart', 'book', 'trades'],
      rects: [{ left: 0, right: 972 }, { left: 1000, right: 1272 }, { left: 400, right: 700 }],
      box: { left: 0, right: 1600, top: 0, bottom: 600 },
    }
    // Between the chart and the book: before the book.
    expect(seamGap(m, 'trades', 985, 300)).toBe(1)
    // Past the book, where the trades' own empty place is: where it already is.
    expect(seamGap(m, 'trades', 1400, 300)).toBe(3)
    // Over a widget, or off the row: no seam.
    expect(seamGap(m, 'trades', 500, 300)).toBeNull()
    expect(seamGap(m, 'trades', 985, 700)).toBeNull()
  })

  // Low in the row, over a widget's body, means its column; the seam beside
  // it means the row, even that far down.
  it('moves a carried widget into the seam the pointer is in, low in the row', () => {
    const dockRef = { current: seamed() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book', 'trades'], setDock }))
    act(() => result.current.startMove('trades', { clientX: 1400, clientY: 16 }))
    act(() => { fire('pointermove', 985, 450) })
    expect(result.current.session.stack).toBeNull()
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades'])).toEqual(['chart', 'trades', 'book'])
  })

  it('puts a new widget into the seam the pointer is in, low in the row', () => {
    const dockRef = { current: seamed() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('funding', { clientX: 900, clientY: 300 }))
    act(() => { fire('pointermove', 1285, 450) })
    expect(result.current.session.stack).toBeNull()
    expect(result.current.session.gap).toBe(2)
    act(() => { fire('pointerdown', 1285, 450, { button: 0 }) })
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades'])).toEqual(['chart', 'book', 'funding', 'trades'])
  })

  it('puts a new widget between the two widgets of a column either side of the seam', () => {
    const dock = document.createElement('div')
    dock.getBoundingClientRect = () => ({ left: 0, right: 1600, top: 0, bottom: 600 })
    const col = document.createElement('div')
    col.className = 'dock-col'
    col.dataset.widget = 'book'
    col.getBoundingClientRect = () => ({ left: 1000, right: 1300, top: 0, bottom: 600 })
    const cell = (id, top, bottom) => {
      const c = document.createElement('div')
      c.className = 'dock-cell'
      const f = document.createElement('section')
      f.className = 'wf'
      f.dataset.widget = id
      f.getBoundingClientRect = () => ({ left: 1000, right: 1300, top, bottom })
      c.appendChild(f)
      return c
    }
    const grip = document.createElement('div')
    grip.className = 'row-grip'
    grip.getBoundingClientRect = () => ({ left: 1000, right: 1300, top: 286, bottom: 314 })
    col.append(cell('book', 0, 286), grip, cell('trades', 314, 600))
    dock.appendChild(col)
    document.body.appendChild(dock)

    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef: { current: dock }, setDock }))
    act(() => result.current.startAdd('funding', { clientX: 900, clientY: 300 }))
    act(() => { fire('pointermove', 1150, 300) })
    expect(result.current.session.stack).toMatchObject({ id: 'book', where: 'below', between: 'Trades', rect: { top: 286, height: 28 } })
    act(() => { fire('pointerdown', 1150, 300, { button: 0 }) })
    const docked = [{ stack: ['book', 'trades'], sizes: [0.5, 0.5] }]
    expect(setDock.mock.calls[0][0](docked)[0].stack).toEqual(['book', 'funding', 'trades'])
  })
})

// A new widget on the pointer: the row holds a place open for it at the gap
// the pointer is over, as wide as the widget, and nowhere else.
describe('making room for a new widget', () => {
  it('opens the gap under the pointer, and closes it off the row', () => {
    const dockRef = { current: row() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('trades', { clientX: -1000, clientY: -1000 }))
    expect(result.current.session.gap).toBeNull()
    // Over the right half of the chart, along the top: between it and the book.
    act(() => { fire('pointermove', 1000, 20) })
    expect(result.current.session.gap).toBe(1)
    // Off the row: no place held open.
    act(() => { fire('pointermove', 1000, 700) })
    expect(result.current.session.gap).toBeNull()
  })

  // The place is in the row, so the book has moved over to make it. Over the
  // place, the gap is the one it is in, wherever on it the pointer is, so it
  // never hops away from under the pointer.
  it('keeps the gap while the pointer is over the place held open for it', () => {
    const dock = row()
    const book = dock.children[1]
    book.getBoundingClientRect = () => ({ left: 1566, right: 1866, top: 0, bottom: 600 })
    const ghost = document.createElement('div')
    ghost.className = 'dock-ghost'
    ghost.getBoundingClientRect = () => ({ left: 1306, right: 1566, top: 0, bottom: 600 })
    dock.insertBefore(ghost, book)
    dock.getBoundingClientRect = () => ({ left: 0, right: 1900, top: 0, bottom: 600 })
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef: { current: dock }, setDock }))
    act(() => result.current.startAdd('trades', { clientX: -1000, clientY: -1000 }))
    for (const x of [1310, 1440, 1560]) {
      act(() => { fire('pointermove', x, 20) })
      expect(result.current.session.gap).toBe(1)
      // Low on the place too: it is not a widget, so there is no column to join.
      act(() => { fire('pointermove', x, 450) })
      expect(result.current.session).toMatchObject({ gap: 1, stack: null })
    }
    act(() => { fire('pointerdown', 1440, 450, { button: 0 }) })
    expect(setDock.mock.calls[0][0](['chart', 'book'])).toEqual(['chart', 'trades', 'book'])
  })
})

// Near a widget's left or right side, low in the row, the pointer means the
// gap on that side rather than the widget's column: the widget on the far
// right has no seam past it to aim at, so its own right side is the way to
// the end of the row. Its middle still means above it or below it.
describe('the sides of a widget', () => {
  it('put a new widget beside the widget, and its middle into its column', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('funding', { clientX: -1000, clientY: -1000 }))
    // The trades run from 1300 to 1600, against the row's right end.
    act(() => { fire('pointermove', 1580, 150) })
    expect(result.current.session).toMatchObject({ gap: 3, stack: null })
    act(() => { fire('pointermove', 1580, 450) })
    expect(result.current.session).toMatchObject({ gap: 3, stack: null })
    act(() => { fire('pointermove', 1320, 450) })
    expect(result.current.session).toMatchObject({ gap: 2, stack: null })
    act(() => { fire('pointermove', 1450, 450) })
    expect(result.current.session.stack).toMatchObject({ id: 'trades', where: 'below' })
    act(() => { fire('pointerdown', 1580, 450, { button: 0 }) })
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades'])).toEqual(['chart', 'book', 'trades', 'funding'])
  })

  it('leave a carried widget in the row rather than joining a column', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, dock: ['chart', 'book', 'trades'], setDock }))
    act(() => result.current.startMove('book', { clientX: 1100, clientY: 16 }))
    act(() => { fire('pointermove', 1580, 450) })
    expect(result.current.session.stack).toBeNull()
  })
})

// From a gap into a widget's middle, the place opened in the row stays open:
// closed, the widget would slide out from under the pointer aiming at it.
describe('the place held open while aiming at a column', () => {
  it('keeps the gap over a widget\'s middle, and lets it go off the row', () => {
    const dockRef = { current: row3() }
    const setDock = vi.fn()
    const { result } = renderHook(() => useDockPlacement({ dockRef, setDock }))
    act(() => result.current.startAdd('funding', { clientX: -1000, clientY: -1000 }))
    act(() => { fire('pointermove', 1580, 450) })
    expect(result.current.session).toMatchObject({ gap: 3, stack: null })
    act(() => { fire('pointermove', 1450, 450) })
    expect(result.current.session).toMatchObject({ gap: 3, stack: { id: 'trades', where: 'below' } })
    act(() => { fire('pointermove', 1450, 700) })
    expect(result.current.session).toMatchObject({ gap: null, stack: null })
    // The click over the middle still means the column.
    act(() => { fire('pointermove', 1580, 450) })
    act(() => { fire('pointerdown', 1450, 450, { button: 0 }) })
    expect(setDock.mock.calls[0][0](['chart', 'book', 'trades']))
      .toEqual(['chart', 'book', { stack: ['trades', 'funding'], sizes: [0.5, 0.5] }])
  })
})

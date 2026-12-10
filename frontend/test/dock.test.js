import { describe, expect, it } from 'vitest'
import {
  ADDABLE, CHART_MIN, DEFAULT_DOCK, WIDGETS, colFloor, detach, dockIds, fits, fitsRow, floorOf, setSizes, stackOnto, dockFromLegacy, gapAt, gripEdge, seamAt, insertAt, moveTo, normalizeDock, removeWidget,
} from '../src/app/dock/dock.js'

// Three widgets side by side: a narrow one, the wide chart, a narrow one.
const RECTS = [
  { left: 0, right: 300 },
  { left: 300, right: 1300 },
  { left: 1300, right: 1600 },
]

describe('the dock', () => {
  it('cleans a stored dock: unknown ids, repeats, and a missing chart', () => {
    expect(normalizeDock(['book', 'nope', 'book', 'ticket', 'trades'])).toEqual(['chart', 'book', 'ticket', 'trades'])
    expect(normalizeDock(['trades', 'ticket', 'chart'])).toEqual(['trades', 'ticket', 'chart'])
    expect(normalizeDock(null)).toEqual(DEFAULT_DOCK)
    expect(DEFAULT_DOCK).toEqual(['chart', 'ticket', 'book'])
    expect(normalizeDock('chart')).toEqual(DEFAULT_DOCK)
  })

  // A dock saved while the ticket was a column inside the chart has no ticket
  // in it. Drawn as saved, that desk would have no way to size an order.
  it("puts the ticket back against the chart's right edge in a dock saved without one", () => {
    expect(normalizeDock(['chart', 'book', 'trades'])).toEqual(['chart', 'ticket', 'book', 'trades'])
    expect(normalizeDock(['book', 'chart'])).toEqual(['book', 'chart', 'ticket'])
    expect(normalizeDock(['trades'])).toEqual(['chart', 'ticket', 'trades'])
  })

  // The watchlist opens from its button in the header now, not as a widget.
  // A desk saved with it as a column, alone or in a stack, comes back without
  // it, and the add menu does not offer it.
  it('drops the watchlist from a desk saved while it was a widget', () => {
    expect(normalizeDock(['chart', 'ticket', 'book', 'watchlist'])).toEqual(['chart', 'ticket', 'book'])
    expect(normalizeDock(['chart', 'ticket', { stack: ['book', 'watchlist'], sizes: [0.5, 0.5] }]))
      .toEqual(['chart', 'ticket', 'book'])
    expect(ADDABLE).not.toContain('watchlist')
    expect(WIDGETS.watchlist).toBeUndefined()
  })

  it('brings a screen from before widgets back as it was', () => {
    expect(dockFromLegacy(false)).toEqual(['chart', 'ticket', 'book'])
    expect(dockFromLegacy(true)).toEqual(['chart', 'ticket', 'book'])
  })

  it('keeps the ticket out of the add menu and on the desk', () => {
    expect(ADDABLE).not.toContain('ticket')
    expect(ADDABLE).not.toContain('chart')
    const dock = ['chart', 'ticket', 'book']
    expect(removeWidget(dock, 'ticket')).toBe(dock)
  })

  it('moves the ticket to the left of the chart, and past the book', () => {
    expect(moveTo(['chart', 'ticket', 'book'], 'ticket', 0)).toEqual(['ticket', 'chart', 'book'])
    expect(moveTo(['chart', 'ticket', 'book'], 'ticket', 3)).toEqual(['chart', 'book', 'ticket'])
    expect(gripEdge(['ticket', 'chart'], 'ticket')).toBe('right')
    expect(gripEdge(['chart', 'book', 'ticket'], 'ticket')).toBe('left')
  })

  it('moves the book to the left of the chart, and between the chart and the list', () => {
    expect(moveTo(['chart', 'book'], 'book', 0)).toEqual(['book', 'chart'])
    expect(moveTo(['chart', 'funding', 'book'], 'book', 1)).toEqual(['chart', 'book', 'funding'])
    expect(moveTo(['book', 'chart', 'funding'], 'book', 3)).toEqual(['chart', 'funding', 'book'])
  })

  it('leaves the dock alone when a widget is dropped beside itself', () => {
    const dock = ['chart', 'book']
    expect(moveTo(dock, 'book', 1)).toBe(dock)
    expect(moveTo(dock, 'book', 2)).toBe(dock)
    expect(moveTo(dock, 'nope', 0)).toBe(dock)
  })

  it('puts a new widget into the gap it was dropped in, once', () => {
    expect(insertAt(['chart', 'book'], 'funding', 1)).toEqual(['chart', 'funding', 'book'])
    expect(insertAt(['chart', 'book'], 'funding', 0)).toEqual(['funding', 'chart', 'book'])
    expect(insertAt(['chart', 'book'], 'funding', 99)).toEqual(['chart', 'book', 'funding'])
    const dock = ['chart', 'book']
    expect(insertAt(dock, 'book', 0)).toBe(dock)
    expect(insertAt(dock, 'nope', 0)).toBe(dock)
  })

  it('never takes the chart off', () => {
    const dock = ['chart', 'book']
    expect(removeWidget(dock, 'chart')).toBe(dock)
    expect(removeWidget(dock, 'book')).toEqual(['chart'])
  })

  it('reads the gap under the pointer off the halves of each widget', () => {
    expect(gapAt(RECTS, 10)).toBe(0)
    expect(gapAt(RECTS, 200)).toBe(1)
    expect(gapAt(RECTS, 700)).toBe(1)
    expect(gapAt(RECTS, 900)).toBe(2)
    expect(gapAt(RECTS, 1500)).toBe(3)
    expect(gapAt([], 50)).toBe(0)
  })

  // The seams are the places between widgets, so the pointer in one says
  // which gap it means, and over a widget it says nothing.
  it('reads the seam under the pointer, ends included', () => {
    const others = [{ left: 0, right: 1000 }, { left: 1028, right: 1300 }]
    expect(seamAt(others, 1010, 0, 1600)).toBe(1)
    expect(seamAt(others, 1400, 0, 1600)).toBe(2)
    expect(seamAt(others, 500, 0, 1600)).toBeNull()
    expect(seamAt(others, 1100, 0, 1600)).toBeNull()
  })

  it('faces a grip toward the chart', () => {
    expect(gripEdge(['book', 'chart'], 'book')).toBe('right')
    expect(gripEdge(['chart', 'book'], 'book')).toBe('left')
  })

  // The desk that started this: six widgets on a 1524 pixel row left the chart
  // 208 pixels. At their floors they need 480 + 180 + 220 + 232 + 232 + 272
  // and five gaps of 6, 1646 in all, which that row does not have.
  it('fits a widget only where every widget at its floor still fits', () => {
    expect(CHART_MIN).toBe(480)
    expect(floorOf('chart')).toBe(480)
    expect(floorOf('trades')).toBe(WIDGETS.trades.width.min)
    const four = ['chart', 'ticket', 'trades', 'book']
    expect(fits(four, 'funding', 1367, 6)).toBe(false)
    expect(fits(four, 'funding', 1368, 6)).toBe(true)
    expect(fits(['chart', 'ticket'], 'book', 1524, 6)).toBe(true)
  })

  // A column of widgets one under another, sharing its height.
  describe('a column of several widgets', () => {
    const col = { stack: ['book', 'trades'], sizes: [0.5, 0.5] }
    const docked = ['chart', 'ticket', col, 'funding']

    it('reads back from a saved dock, and takes out what cannot share a column', () => {
      expect(normalizeDock(docked)).toEqual(docked)
      expect(normalizeDock(['chart', 'ticket', { stack: ['book', 'chart', 'nope', 'book'] }]))
        .toEqual(['chart', 'ticket', 'book'])
      expect(normalizeDock(['chart', { stack: ['book', 'ticket', 'trades'], sizes: [1, 1, 1] }]))
        .toEqual(['chart', { stack: ['book', 'trades'], sizes: [0.5, 0.5] }, 'ticket'])
      // Shares are kept, made to add up, and evened out where they make no sense.
      expect(normalizeDock(['chart', 'ticket', { stack: ['book', 'trades'], sizes: [3, 1] }])[2].sizes)
        .toEqual([0.75, 0.25])
      expect(normalizeDock(['chart', 'ticket', { stack: ['book', 'trades'], sizes: [-1, 'x'] }])[2].sizes)
        .toEqual([0.5, 0.5])
      // The few desks saved while these were tabs come back as a column.
      expect(normalizeDock(['chart', 'ticket', { tabs: ['book', 'trades'], on: 'trades' }]))
        .toEqual(['chart', 'ticket', col])
      expect(dockIds(docked)).toEqual(['chart', 'ticket', 'book', 'trades', 'funding'])
    })

    it('puts a widget above or below the one it is let go on, sharing the height evenly', () => {
      expect(stackOnto(['chart', 'book', 'trades'], 'trades', 'book'))
        .toEqual(['chart', { stack: ['book', 'trades'], sizes: [0.5, 0.5] }])
      expect(stackOnto(['chart', 'book', 'trades'], 'trades', 'book', 'above'))
        .toEqual(['chart', { stack: ['trades', 'book'], sizes: [0.5, 0.5] }])
      // Into the middle of a column of two.
      const three = stackOnto(docked, 'funding', 'book', 'below')[2]
      expect(three.stack).toEqual(['book', 'funding', 'trades'])
      expect(three.sizes.map((x) => x.toFixed(3))).toEqual(['0.333', '0.333', '0.333'])
    })

    it('never puts the chart or the ticket in a column, either way', () => {
      const dock = ['chart', 'ticket', 'book']
      expect(stackOnto(dock, 'book', 'chart')).toBe(dock)
      expect(stackOnto(dock, 'ticket', 'book')).toBe(dock)
    })

    it('closes up behind a widget taken off, the rest taking its share', () => {
      expect(removeWidget(docked, 'trades')).toEqual(['chart', 'ticket', 'book', 'funding'])
      const three = [{ stack: ['book', 'trades', 'funding'], sizes: [0.5, 0.25, 0.25] }]
      expect(removeWidget(three, 'trades')).toEqual([{ stack: ['book', 'funding'], sizes: [2 / 3, 1 / 3] }])
    })

    it('lets a widget out into a column of its own just after it', () => {
      expect(detach(docked, 'book')).toEqual(['chart', 'ticket', 'trades', 'book', 'funding'])
      expect(detach(docked, 'funding')).toBe(docked)
    })

    it('moves and faces its grip as one column, and keeps the height it is given', () => {
      expect(moveTo(docked, 'trades', 0)).toEqual([col, 'chart', 'ticket', 'funding'])
      expect(gripEdge(docked, 'book')).toBe('left')
      expect(insertAt(docked, 'trades', 0)).toBe(docked)
      expect(setSizes(docked, 'trades', [0.7, 0.3])[2]).toEqual({ stack: ['book', 'trades'], sizes: [0.7, 0.3] })
    })

    // The widest floor in it is the column's: 232 for the book beside 220
    // for the trades.
    it('takes the room of its widest widget, once', () => {
      expect(colFloor(col)).toBe(232)
      const need = 480 + 180 + 232 + 232 + 3 * 6
      expect(fitsRow(docked, need, 6)).toBe(true)
      expect(fitsRow(docked, need - 1, 6)).toBe(false)
    })
  })
})

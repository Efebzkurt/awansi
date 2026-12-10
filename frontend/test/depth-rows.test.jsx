import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import Dom, { sameRow } from '../src/features/ticket/Dom.jsx'
import Book, { sameLevel } from '../src/features/market/Book.jsx'
import { T } from '../src/features/chart/lib/theme.js'

// The ladder redrew all twenty-seven rows for every book update and the book
// all twenty-eight, which was most of what the depth widget cost. A row is
// drawn again now only when something it shows changes. These pin what counts
// as a change, the colours above all: they come from the chart's palette, and
// a row that compared only its numbers would keep the old colours after the
// theme changed until its level next moved.

afterEach(cleanup)

const row = (over = {}) => ({
  r: { t: 10, price: 100, bid: 2, ask: 0 }, max: 5, decimals: 1, touch: null,
  bidColour: '#0f0', askColour: '#f00', ...over,
})

describe('a ladder row', () => {
  it('is the same row when only the object holding it is new', () => {
    expect(sameRow(row(), row({ r: { t: 10, price: 100, bid: 2, ask: 0 } }))).toBe(true)
  })

  it('is drawn again for a size, the scale, the touch or a colour', () => {
    expect(sameRow(row(), row({ r: { t: 10, price: 100, bid: 3, ask: 0 } }))).toBe(false)
    expect(sameRow(row(), row({ r: { t: 10, price: 100, bid: 2, ask: 1 } }))).toBe(false)
    expect(sameRow(row(), row({ max: 6 }))).toBe(false)
    expect(sameRow(row(), row({ touch: 'bid' }))).toBe(false)
    expect(sameRow(row(), row({ decimals: 2 }))).toBe(false)
    expect(sameRow(row(), row({ bidColour: '#00f' }))).toBe(false)
    expect(sameRow(row(), row({ askColour: '#00f' }))).toBe(false)
  })
})

describe('a book level', () => {
  const lvl = (over = {}) => ({ l: { price: 100, size: 2, cum: 5 }, max: 9, decimals: 1, colour: '#0f0', ...over })

  it('is the same level when only the object holding it is new', () => {
    expect(sameLevel(lvl(), lvl({ l: { price: 100, size: 2, cum: 5 } }))).toBe(true)
    expect(sameLevel(lvl({ l: null }), lvl({ l: null }))).toBe(true)
  })

  it('is drawn again for its size, the total under it, the scale or the colour', () => {
    expect(sameLevel(lvl(), lvl({ l: { price: 100, size: 3, cum: 5 } }))).toBe(false)
    expect(sameLevel(lvl(), lvl({ l: { price: 100, size: 2, cum: 6 } }))).toBe(false)
    expect(sameLevel(lvl(), lvl({ l: null }))).toBe(false)
    expect(sameLevel(lvl(), lvl({ max: 10 }))).toBe(false)
    expect(sameLevel(lvl(), lvl({ colour: '#00f' }))).toBe(false)
  })
})

describe('the depth after the theme changes', () => {
  // The bars are drawn in the palette's colours, and the numbers have not moved.
  it('is drawn in the new colours', () => {
    const before = { bid: T.bid, ask: T.ask }
    try {
      const bids = [{ p: 99.9, s: 2 }]
      const asks = [{ p: 100.1, s: 3 }]
      const quote = { bid: 99.9, ask: 100.1 }
      const ladder = (k) => <Dom key={k} bids={bids} asks={asks} quote={quote} rows={5} step={0.1} dp={1} />
      const { container, rerender } = render(ladder('a'))
      const bar = () => container.querySelector('.dom-bar.l')
      T.bid = 'rgb(1, 2, 3)'
      rerender(ladder('a'))
      expect(bar().style.background).toBe('rgb(1, 2, 3)')

      const book = () => <Book bids={bids} asks={asks} quote={quote} rows={3} step={0.1} dp={1} />
      const b = render(book())
      T.ask = 'rgb(4, 5, 6)'
      b.rerender(book())
      expect(b.container.querySelector('.bk-price').style.color).toBe('rgb(4, 5, 6)')
    } finally {
      T.bid = before.bid
      T.ask = before.ask
    }
  })
})

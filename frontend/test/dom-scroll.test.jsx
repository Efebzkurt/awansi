import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import Dom, { clampLook, rowsFor } from '../src/features/ticket/Dom.jsx'

// The ladder was a fixed twenty-seven rows, thirteen a side, whatever the
// panel's height, while the daemon sent sixty bands a side: on BTC grouped by
// ten that was 130 dollars of a book that reached thousands. It now draws as
// many rows as its box holds, and the wheel scrolls it out past them.

afterEach(cleanup)

describe('how many rows the ladder draws', () => {
  it('fills the box, odd so the price has a middle', () => {
    expect(rowsFor(520, 19, 27)).toBe(27)
    expect(rowsFor(900, 19, 27)).toBe(47)
    expect(rowsFor(912, 19, 27)).toBe(47)
  })

  it('keeps its count until there is a box, and seven in a short one', () => {
    expect(rowsFor(0, 19, 27)).toBe(27)
    expect(rowsFor(500, undefined, 27)).toBe(27)
    expect(rowsFor(60, 19, 27)).toBe(7)
  })
})

describe('where a scrolled ladder may sit', () => {
  it('goes no further than the book reaches, with half a ladder of room', () => {
    expect(clampLook(100, 50, [10, 90], 5)).toBe(85)
    expect(clampLook(0, 50, [10, 90], 5)).toBe(15)
    expect(clampLook(60, 50, [10, 90], 5)).toBe(60)
  })

  it('can always come back to the price, and has nowhere to go with no book', () => {
    expect(clampLook(49, 50, [48, 52], 5)).toBe(50)
    expect(clampLook(70, 50, null, 5)).toBe(50)
  })
})

describe('the wheel', () => {
  // Bids from 990 down to 500 and asks from 1010 up to 1500, ten apart, so the
  // book reaches far past a seven-row ladder either way.
  const bids = Array.from({ length: 50 }, (_, i) => ({ p: 990 - i * 10, s: 1 }))
  const asks = Array.from({ length: 50 }, (_, i) => ({ p: 1010 + i * 10, s: 1 }))
  const quote = { bid: 990, ask: 1010 }
  const prices = () => [...document.querySelectorAll('.dom-px')].map((e) => e.textContent)

  it('scrolls the ladder out into the book and Back to price returns it', async () => {
    render(<Dom bids={bids} asks={asks} quote={quote} rows={7} step={10} dp={0} />)
    expect(prices()[3]).toBe('1,000')
    expect(screen.queryByRole('button', { name: 'Back to price' })).toBeNull()

    const box = document.querySelector('.dom-fit')
    await act(async () => { fireEvent.wheel(box, { deltaY: 100 }) })
    // A notch is three rows, and down is lower prices.
    expect(prices()[3]).toBe('970')

    // Held there while the price moves, so a level out in the book stays put.
    // Then the button, on the side the price is on, lets go of it.
    const back = screen.getByRole('button', { name: 'Back to price' })
    expect(back.className).toContain('above')
    await act(async () => { fireEvent.click(back) })
    expect(prices()[3]).toBe('1,000')
    expect(screen.queryByRole('button', { name: 'Back to price' })).toBeNull()
  })

  it('stops where the book ends', async () => {
    render(<Dom bids={bids} asks={asks} quote={quote} rows={7} step={10} dp={0} />)
    const box = document.querySelector('.dom-fit')
    for (let i = 0; i < 40; i++) await act(async () => { fireEvent.wheel(box, { deltaY: -100 }) })
    // The farthest ask is 1,500, at the top row with nothing past it.
    expect(prices()[0]).toBe('1,500')
  })
})

describe('a fast spin', () => {
  it('moves three rows a notch even when the notches land before a render', async () => {
    const bids = Array.from({ length: 50 }, (_, i) => ({ p: 990 - i * 10, s: 1 }))
    const asks = Array.from({ length: 50 }, (_, i) => ({ p: 1010 + i * 10, s: 1 }))
    render(<Dom bids={bids} asks={asks} quote={{ bid: 990, ask: 1010 }} rows={7} step={10} dp={0} />)
    const box = document.querySelector('.dom-fit')
    await act(async () => {
      for (let i = 0; i < 5; i++) box.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }))
    })
    expect(document.querySelectorAll('.dom-px')[3].textContent).toBe('850')
  })
})

describe('Back to price', () => {
  // The ladder re-anchors only once the price is most of the way to an edge,
  // so its anchor can sit rows away from the price. Back to price went to the
  // anchor, and the price was not on the middle row it came back to.
  it('puts the price itself on the middle row', async () => {
    const bids = Array.from({ length: 50 }, (_, i) => ({ p: 990 - i * 10, s: 1 }))
    const asks = Array.from({ length: 50 }, (_, i) => ({ p: 1030 + i * 10, s: 1 }))
    const view = render(<Dom bids={bids} asks={asks} quote={{ bid: 990, ask: 1010 }} rows={7} step={10} dp={0} />)
    const box = document.querySelector('.dom-fit')
    await act(async () => { fireEvent.wheel(box, { deltaY: 300 }) })
    // A row up: not far enough to move the anchor.
    await act(async () => { view.rerender(<Dom bids={bids} asks={asks} quote={{ bid: 1000, ask: 1020 }} rows={7} step={10} dp={0} />) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back to price' })) })
    expect(document.querySelectorAll('.dom-px')[3].textContent).toBe('1,010')
  })
})

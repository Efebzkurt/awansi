import { describe, expect, it, vi } from 'vitest'
import { createMarketStore, INITIAL } from '../src/features/market/store.js'

// The market store holds what the socket pushes and tells the widgets that
// draw it, once a frame. See src/features/market/store.js. These are the
// promises the rest of the terminal leans on: a write is there to read at once,
// the telling waits for a frame and happens once however many writes came
// before it, and a write that changes nothing tells nobody.

// A store whose frames are run by hand: `frame()` is the next animation frame.
function manual() {
  const queued = []
  const store = createMarketStore({ schedule: (fn) => queued.push(fn) })
  const frame = () => { for (const fn of queued.splice(0)) fn() }
  return { store, frame, queued }
}

describe('the market store', () => {
  it('starts each slice where the hook it replaced started its state', () => {
    const { store } = manual()
    expect(store.get('quotes')).toEqual({})
    expect(store.get('tape')).toEqual({ key: '', prints: [] })
    expect(store.get('tickers')).toBeNull()
    expect(Object.keys(INITIAL).sort()).toEqual(
      ['books', 'funding', 'quotes', 'series', 'status', 'tape', 'tickers'],
    )
  })

  it('has a write there to read at once, before anybody is told', () => {
    const { store } = manual()
    const heard = vi.fn()
    store.subscribe('books', heard)
    store.set('books', { 'hyperliquid:BTCUSDC': { bids: [[1, 1]], asks: [] } })
    expect(store.get('books')['hyperliquid:BTCUSDC'].bids).toEqual([[1, 1]])
    expect(heard).not.toHaveBeenCalled()
  })

  it('takes an updater of the value held, as a useState setter does', () => {
    const { store } = manual()
    store.set('quotes', (q) => ({ ...q, a: 1 }))
    store.set('quotes', (q) => ({ ...q, b: 2 }))
    expect(store.get('quotes')).toEqual({ a: 1, b: 2 })
  })

  it('tells each subscriber once a frame, however many writes came before it', () => {
    const { store, frame, queued } = manual()
    const books = vi.fn()
    const quotes = vi.fn()
    store.subscribe('books', books)
    store.subscribe('quotes', quotes)
    for (let i = 0; i < 20; i++) store.set('books', { k: { bids: [[i, 1]], asks: [] } })
    store.set('quotes', { k: { bid: 1, ask: 2 } })
    // One frame asked for, not twenty-one.
    expect(queued).toHaveLength(1)
    frame()
    expect(books).toHaveBeenCalledTimes(1)
    expect(quotes).toHaveBeenCalledTimes(1)
  })

  it('tells only the slices that changed', () => {
    const { store, frame } = manual()
    const books = vi.fn()
    const tape = vi.fn()
    store.subscribe('books', books)
    store.subscribe('tape', tape)
    store.set('books', { k: {} })
    frame()
    expect(books).toHaveBeenCalledTimes(1)
    expect(tape).not.toHaveBeenCalled()
  })

  it('tells nobody about a write that changes nothing, and asks for no frame', () => {
    const { store, queued } = manual()
    const heard = vi.fn()
    store.subscribe('series', heard)
    const held = store.get('series')
    store.set('series', (prev) => prev)
    store.set('series', held)
    expect(queued).toHaveLength(0)
    expect(heard).not.toHaveBeenCalled()
  })

  it('tells nothing while no frame comes, as in a tab nobody is looking at, and then once', () => {
    // A hidden tab gets no animation frames. Everything written while it is
    // hidden is held and current; nothing is drawn until it is looked at.
    const { store, frame } = manual()
    const heard = vi.fn()
    store.subscribe('tape', heard)
    for (let i = 1; i <= 500; i++) store.set('tape', { key: 'x', prints: [{ seq: i }] })
    expect(heard).not.toHaveBeenCalled()
    expect(store.get('tape').prints[0].seq).toBe(500)
    frame()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('asks for another frame for writes that land after one was told', () => {
    const { store, frame, queued } = manual()
    const heard = vi.fn()
    store.subscribe('status', heard)
    store.set('status', { a: 1 })
    frame()
    store.set('status', { a: 2 })
    expect(queued).toHaveLength(1)
    frame()
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('does not skip a subscriber when another lets go while being told', () => {
    const { store, frame } = manual()
    const second = vi.fn()
    let offFirst = () => {}
    offFirst = store.subscribe('books', () => offFirst())
    store.subscribe('books', second)
    store.set('books', { k: 1 })
    frame()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('tells at once when asked to flush', () => {
    const { store } = manual()
    const heard = vi.fn()
    store.subscribe('funding', heard)
    store.set('funding', { k: { rate: 1 } })
    store.flush()
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

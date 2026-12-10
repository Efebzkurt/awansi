// Everything the market pushes, held outside React.
//
// The socket used to write each frame into useState inside useSeries, which
// App calls, so every book, quote, print, candle and status frame re-rendered
// App and with it the whole desk: the charts, the ticket, the watchlist, the
// blotter and every row of the tape, for a frame that changed one of them.
// Frames arrive faster than that render finishes, and the main thread never
// went idle.
//
// So the state lives here. It is the same state, the same objects keyed the
// same way (quotes by venue and symbol, series by pane), written by the same
// updater functions useSeries always used. What changed is who hears about a
// write: whoever subscribed to that slice, which is the widget that draws it,
// and not App.
//
// A write lands at once, so anything reading the store in the middle of a
// frame (the socket handler's hole check, a click that needs the live price)
// reads the newest value. Telling the subscribers waits for the next animation
// frame and happens once for however many frames arrived before it: twenty
// book updates inside one frame are one render of the book. A tab nobody is
// looking at gets no animation frames, so it renders nothing at all until it
// is looked at again, and then once, with everything current.

import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'

/** The slices, and what each holds before anything has arrived. */
export const INITIAL = Object.freeze({
  // Best bid and ask, by venue and symbol. See mk in useSeries.
  quotes: {},
  // What a perpetual costs to hold, and the venue's mark, by venue and symbol.
  funding: {},
  // The trades widget's prints, newest first, and the market they are on.
  tape: { key: '', prints: [] },
  // The watchlist's rows, by symbol. Null until the first frame.
  tickers: null,
  // Each pane's candles, by pane id.
  series: {},
  // Each market's depth, by venue and symbol.
  books: {},
  // What the server says about each market's venue connection, by venue and symbol.
  status: {},
})

// One animation frame, or a short timer where there is no screen to draw on.
const nextFrame = (fn) => (typeof requestAnimationFrame === 'function'
  ? requestAnimationFrame(fn)
  : setTimeout(fn, 16))

/**
 * A store with one value per slice.
 *
 * `schedule` is how a pending notification is put off, the next animation
 * frame by default. A test passes its own, or calls flush.
 */
export function createMarketStore({ schedule = nextFrame } = {}) {
  const state = { ...INITIAL }
  const subs = new Map()
  const dirty = new Set()
  let pending = false

  const flush = () => {
    pending = false
    if (!dirty.size) return
    const slices = [...dirty]
    dirty.clear()
    for (const slice of slices) {
      // A copy, so a listener that unsubscribes while this runs does not skip
      // the one after it.
      for (const fn of [...(subs.get(slice) || [])]) fn()
    }
  }

  return {
    get: (slice) => state[slice],

    /**
     * Replace a slice, with a value or an updater of the one held, as a
     * useState setter does. The same value back is no change and nobody is
     * told.
     */
    set(slice, next) {
      const prev = state[slice]
      const value = typeof next === 'function' ? next(prev) : next
      if (Object.is(value, prev)) return
      state[slice] = value
      dirty.add(slice)
      if (!pending) {
        pending = true
        schedule(flush)
      }
    },

    /** Called after the slice changes, at most once per frame. Returns the way out. */
    subscribe(slice, fn) {
      let set = subs.get(slice)
      if (!set) subs.set(slice, (set = new Set()))
      set.add(fn)
      return () => set.delete(fn)
    },

    /** Tell everybody now rather than at the next frame. */
    flush,
  }
}

/** The terminal's store, given by App. See useSeries. */
export const MarketContext = createContext(null)

export function useMarketStore() {
  const store = useContext(MarketContext)
  if (!store) throw new Error('a live market widget is drawn outside the MarketContext App gives')
  return store
}

/**
 * One slice, whole, re-rendering whoever asks whenever it changes.
 */
export function useSlice(slice) {
  const store = useMarketStore()
  const subscribe = useCallback((fn) => store.subscribe(slice, fn), [store, slice])
  return useSyncExternalStore(subscribe, () => store.get(slice))
}

/**
 * One entry of a slice, re-rendering only when that entry changes: the book
 * on the market the widget reads, not every book that moved.
 */
export function useSliceValue(slice, key) {
  return useSelect(slice, (v) => (v && key != null ? v[key] : undefined))
}

/**
 * Something worked out of a slice, re-rendering only when the answer changes.
 * The answer is compared by identity, so it should be a number, a string or a
 * value already held in the slice, not an object built fresh on every call.
 */
export function useSelect(slice, pick) {
  const store = useMarketStore()
  const subscribe = useCallback((fn) => store.subscribe(slice, fn), [store, slice])
  return useSyncExternalStore(subscribe, () => pick(store.get(slice)))
}

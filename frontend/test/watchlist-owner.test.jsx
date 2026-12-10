import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

vi.mock('../src/shared/api/market.js', () => ({
  loadSeed: vi.fn(async () => [{ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: '' }]),
}))
vi.mock('../src/shared/api/workspace.js', () => ({
  fetchWorkspace: vi.fn(),
  saveWorkspace: vi.fn(async () => ({ ok: true })),
}))

import { useWatchlist, watchOwner } from '../src/app/hooks/useWatchlist.js'
import { useWorkspace } from '../src/app/workspace.js'
import { fetchWorkspace, saveWorkspace } from '../src/shared/api/workspace.js'

// The watchlist belongs to an account. A signed-out visitor used to see the
// list of whoever last signed in on that browser, and an account with nothing
// on the server yet took that list over, because the browser kept one copy
// for everybody under one key.

const row = (symbol) => ({ symbol, base: symbol.replace(/USDT$/, ''), quote: 'USDT', name: '' })
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

describe('whose watchlist is on screen', () => {
  it('names the account, the guest, or nobody while the server is asked', () => {
    expect(watchOwner({ authed: true, user: { id: 'a1' } }, false)).toBe('u:a1')
    expect(watchOwner({ authed: false }, false)).toBe('guest')
    expect(watchOwner({ authed: false }, true)).toBe('')
  })

  // A daemon that cannot be reached has not said there is no account, and the screen is not handed to a guest for
  // it.
  it('names nobody when the answer is a guess', () => {
    expect(watchOwner({ authed: false, unsure: true }, false)).toBe('')
  })

  it('does not show a signed-out visitor the last account\'s list', async () => {
    const { result, rerender } = renderHook(({ owner }) => useWatchlist(owner), {
      initialProps: { owner: 'u:a1' },
    })
    await flush()
    act(() => result.current.setWatch([row('SOLUSDT'), row('DOGEUSDT')]))

    rerender({ owner: 'guest' })
    await flush()
    expect(result.current.watch.map((r) => r.symbol)).toEqual(['BTCUSDT'])
  })

  it('does not hand one account\'s list to the next one to sign in', async () => {
    const { result, rerender } = renderHook(({ owner }) => useWatchlist(owner), {
      initialProps: { owner: 'u:a1' },
    })
    await flush()
    act(() => result.current.setWatch([row('SOLUSDT')]))

    rerender({ owner: 'u:b2' })
    await flush()
    expect(result.current.watch.map((r) => r.symbol)).toEqual(['BTCUSDT'])
    expect(JSON.parse(localStorage.getItem('tb.watchlist.v1:u:b2')).map((r) => r.symbol)).toEqual(['BTCUSDT'])

    rerender({ owner: 'u:a1' })
    expect(result.current.watch.map((r) => r.symbol)).toEqual(['SOLUSDT'])
  })

  it('stops reading the one key the whole browser shared', async () => {
    localStorage.setItem('tb.watchlist.v1', JSON.stringify([row('PEPEUSDT')]))
    const { result } = renderHook(() => useWatchlist('guest'))
    await flush()
    expect(result.current.watch.map((r) => r.symbol)).toEqual(['BTCUSDT'])
    expect(localStorage.getItem('tb.watchlist.v1')).toBeNull()
  })

  it('waits for the server to say who is here before showing or saving a list', async () => {
    const { result } = renderHook(() => useWatchlist(''))
    await flush()
    expect(result.current.watch).toBeNull()
    expect(Object.keys(localStorage).filter((k) => k.startsWith('tb.watchlist'))).toEqual([])
  })
})

describe('the account\'s list on another machine', () => {
  const me = { authed: true, user: { id: 'a1' } }
  const answer = (doc) => ({ ok: true, json: async () => ({ workspace: doc }) })

  it('is read again when this window is come back to', async () => {
    fetchWorkspace.mockResolvedValueOnce(answer({ watch: [row('BTCUSDT')] }))
    const apply = vi.fn()
    const refresh = vi.fn()
    renderHook(() => useWorkspace(me, { watch: [row('BTCUSDT')] }, apply, refresh))
    await flush()
    expect(apply).toHaveBeenCalledTimes(1)

    fetchWorkspace.mockResolvedValueOnce(answer({ watch: [row('BTCUSDT'), row('ETHUSDT')] }))
    act(() => { window.dispatchEvent(new Event('focus')) })
    await flush()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh.mock.calls[0][0].watch.map((r) => r.symbol)).toEqual(['BTCUSDT', 'ETHUSDT'])
  })

  it('saves nothing before the account\'s copy has answered', async () => {
    vi.useFakeTimers()
    let answerNow
    fetchWorkspace.mockReturnValueOnce(new Promise((r) => { answerNow = r }))
    const { rerender } = renderHook(({ snap }) => useWorkspace(me, snap, () => {}), {
      initialProps: { snap: { watch: [] } },
    })
    rerender({ snap: { watch: [row('BTCUSDT')] } })
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(saveWorkspace).not.toHaveBeenCalled()
    answerNow(answer({ watch: [row('SOLUSDT')] }))
  })

  it('does not pull a refresh over a change still waiting to be saved', async () => {
    fetchWorkspace.mockResolvedValue(answer({ watch: [row('BTCUSDT')] }))
    const refresh = vi.fn()
    const { rerender } = renderHook(({ snap }) => useWorkspace(me, snap, () => {}, refresh), {
      initialProps: { snap: { watch: [row('BTCUSDT')] } },
    })
    await flush()
    rerender({ snap: { watch: [row('BTCUSDT'), row('XRPUSDT')] } })
    act(() => { window.dispatchEvent(new Event('focus')) })
    await flush()
    expect(refresh).not.toHaveBeenCalled()
  })
})

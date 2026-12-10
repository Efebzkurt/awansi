/**
 * A market keeps at most MAX_DRAWINGS drawings. Past that the browser's
 * storage could refuse the save without a word and the newest work would be
 * gone on reload, so the next drawing is refused out loud instead.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MAX_DRAWINGS, useDrawings } from '../src/features/chart/lib/useDrawings.js'

const KEY = 'tb.drawings.v1'
const line = (id) => ({ id, tool: 'hline', a: { t: 1, p: 100 }, b: { t: 2, p: 100 } })
const lines = (n, prefix = 'd') => Array.from({ length: n }, (_, i) => line(`${prefix}${i}`))

beforeEach(() => localStorage.clear())

describe('the drawing limit', () => {
  it('is 500', () => {
    expect(MAX_DRAWINGS).toBe(500)
  })

  it('refuses the drawing after the limit, and says so', () => {
    localStorage.setItem(KEY, JSON.stringify({ BTCUSDT: lines(MAX_DRAWINGS - 1) }))
    const onFull = vi.fn()
    const { result } = renderHook(() => useDrawings({ onFull }))

    act(() => result.current.addDrawing('BTCUSDT', line('last'), 0))
    expect(result.current.drawingsBySym.BTCUSDT).toHaveLength(MAX_DRAWINGS)
    expect(onFull).not.toHaveBeenCalled()

    act(() => result.current.addDrawing('BTCUSDT', line('over'), 0))
    expect(result.current.drawingsBySym.BTCUSDT).toHaveLength(MAX_DRAWINGS)
    expect(result.current.drawingsBySym.BTCUSDT.some((d) => d.id === 'over')).toBe(false)
    expect(onFull).toHaveBeenCalledWith('BTCUSDT')
  })

  it('counts each market apart', () => {
    localStorage.setItem(KEY, JSON.stringify({ BTCUSDT: lines(MAX_DRAWINGS) }))
    const onFull = vi.fn()
    const { result } = renderHook(() => useDrawings({ onFull }))

    act(() => result.current.addDrawing('ETHUSDT', line('e'), 0))
    expect(result.current.drawingsBySym.ETHUSDT).toHaveLength(1)
    expect(onFull).not.toHaveBeenCalled()
  })

  it('draws again once one is removed', () => {
    localStorage.setItem(KEY, JSON.stringify({ BTCUSDT: lines(MAX_DRAWINGS) }))
    const { result } = renderHook(() => useDrawings({ onFull: () => {} }))

    act(() => result.current.removeDrawing('BTCUSDT', 'd0'))
    act(() => result.current.addDrawing('BTCUSDT', line('new'), 0))
    expect(result.current.drawingsBySym.BTCUSDT.some((d) => d.id === 'new')).toBe(true)
  })

  // Saved before there was a limit: kept whole, never trimmed.
  it('keeps a longer list saved before the limit', () => {
    localStorage.setItem(KEY, JSON.stringify({ BTCUSDT: lines(MAX_DRAWINGS + 20) }))
    const { result } = renderHook(() => useDrawings())
    expect(result.current.drawingsBySym.BTCUSDT).toHaveLength(MAX_DRAWINGS + 20)
  })
})

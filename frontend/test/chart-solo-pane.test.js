import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { soloOf, useSoloPane } from '../src/features/chart/lib/solo.js'

const four = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

describe('soloOf', () => {
  it('is the chosen chart while the widget is full screen', () => {
    expect(soloOf(true, 'b', four)).toBe('b')
  })

  it('is the whole layout outside full screen', () => {
    expect(soloOf(false, 'b', four)).toBe(null)
  })

  it('is the whole layout with one chart', () => {
    expect(soloOf(true, 'a', [{ id: 'a' }])).toBe(null)
  })

  it('lets go of a chart that has left the layout', () => {
    expect(soloOf(true, 'z', four)).toBe(null)
  })
})

describe('useSoloPane', () => {
  it('offers the buttons only on a full screen of several charts', () => {
    const { result, rerender } = renderHook(({ full, panes }) => useSoloPane(full, panes), {
      initialProps: { full: false, panes: four },
    })
    expect(result.current.can).toBe(false)
    rerender({ full: true, panes: four })
    expect(result.current.can).toBe(true)
    rerender({ full: true, panes: [{ id: 'a' }] })
    expect(result.current.can).toBe(false)
  })

  it('gives one chart the screen and takes it back on the second press', () => {
    const { result } = renderHook(() => useSoloPane(true, four))
    act(() => result.current.toggle('c'))
    expect(result.current.id).toBe('c')
    act(() => result.current.toggle('c'))
    expect(result.current.id).toBe(null)
  })

  it('starts from the layout again after full screen is left', () => {
    const { result, rerender } = renderHook(({ full }) => useSoloPane(full, four), {
      initialProps: { full: true },
    })
    act(() => result.current.toggle('b'))
    rerender({ full: false })
    expect(result.current.id).toBe(null)
    rerender({ full: true })
    expect(result.current.id).toBe(null)
  })
})

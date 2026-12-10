import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'

import { usePhoneQuery, PhoneContext, useIsPhone, PHONE_QUERY } from '../src/shared/lib/phone.js'
import EntryStrip from '../src/features/chart/overlays/EntryStrip.jsx'

// A matchMedia that answers the phone query as told, and can change its mind.
function mockMedia(matches) {
  const listeners = new Set()
  const q = {
    matches,
    media: PHONE_QUERY,
    addEventListener: (_t, f) => listeners.add(f),
    removeEventListener: (_t, f) => listeners.delete(f),
  }
  window.matchMedia = vi.fn(() => q)
  return {
    set(v) { q.matches = v; listeners.forEach((f) => f()) },
  }
}

afterEach(() => {
  cleanup()
  delete window.matchMedia
  delete document.documentElement.dataset.device
})

describe('which windows are phones', () => {
  it('marks the document while the window is a phone, and only then', () => {
    const media = mockMedia(true)
    const { result } = renderHook(() => usePhoneQuery())
    expect(result.current).toBe(true)
    expect(document.documentElement.dataset.device).toBe('phone')

    // Turned or widened past the line: the desk, and nothing of the phone's
    // left on the document for its rules to hang off.
    act(() => media.set(false))
    expect(result.current).toBe(false)
    expect(document.documentElement.dataset.device).toBeUndefined()
  })

  // The phone's parts lay themselves out under the phone's rules from their
  // very first layout, which is before any effect of the hook's own. Marked
  // later, the order type wheel placed itself under the desk's rules, at the
  // top of its drum with no room to turn up.
  it('marks the document before the parts it renders lay themselves out', () => {
    const media = mockMedia(true)
    const seen = []
    function Part({ phone }) {
      useLayoutEffect(() => { seen.push([phone, document.documentElement.dataset.device ?? null]) }, [phone])
      return null
    }
    function Root() {
      const phone = usePhoneQuery()
      return <Part phone={phone} />
    }
    render(<Root />)
    expect(seen[0]).toEqual([true, 'phone'])

    // And the same when a window crosses the line while open.
    media.set(false)
    act(() => {})
    act(() => media.set(true))
    expect(seen.at(-1)).toEqual([true, 'phone'])
  })

  it('leaves a desk window unmarked', () => {
    mockMedia(false)
    const { result } = renderHook(() => usePhoneQuery())
    expect(result.current).toBe(false)
    expect(document.documentElement.dataset.device).toBeUndefined()
  })

  // A phone held sideways is wider than the line, and still no desk fits in
  // its height.
  it('counts a short screen under a finger as a phone', () => {
    expect(PHONE_QUERY).toContain('(max-width: 899px)')
    expect(PHONE_QUERY).toContain('(pointer: coarse) and (max-height: 520px)')
  })

  it('is false below an App that never said', () => {
    const { result } = renderHook(() => useIsPhone())
    expect(result.current).toBe(false)
  })
})

// A plan on the chart. The desk says what to press; a phone has no right
// button and no W, so it gets the two things to press instead.
describe('the strip on a staged plan', () => {
  const plot = { x: 0, y: 0, w: 300, h: 400 }
  const toY = (p) => 400 - p
  const plan = { staged: true, pending: true, side: 'short', kind: 'limit', entry: 250 }

  // Send and Discard live in the bar under the chart, see phone-desk.test.
  // On a phone there is no strip at all: its "drag the lines" sat over the
  // lines it meant, and it carried nothing a finger needed.
  it('on a phone, is not drawn', () => {
    const { container } = render(
      <PhoneContext.Provider value>
        <EntryStrip position={plan} plot={plot} toY={toY} onFire={vi.fn()} />
      </PhoneContext.Provider>,
    )
    expect(container.innerHTML).toBe('')
  })

  it('on the desk, is the sentence it always was', () => {
    const { container, queryByText } = render(
      <EntryStrip position={plan} plot={plot} toY={toY} boxEnd={150} />,
    )
    expect(queryByText('Send Short')).toBeNull()
    expect(container.textContent).toContain('right click')
  })
})

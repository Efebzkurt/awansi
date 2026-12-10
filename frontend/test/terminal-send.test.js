import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

// A socket that never opens: this is about the function handed back, not the
// traffic.
class QuietSocket {
  static OPEN = 1
  readyState = 0
  addEventListener() {}
  removeEventListener() {}
  close() {}
  send() {}
}
vi.stubGlobal('WebSocket', QuietSocket)

const { useTerminal } = await import('../src/features/market/ws.ts')

describe('the terminal socket', () => {
  // useSeries sends the panes, the watchlist, the marks and the depth step from
  // effects that list send as a dependency. A send rebuilt on every render
  // re-ran all four on every render, which on a live book is about nineteen
  // times a second, each one a full list to the server.
  it('hands back the same send on every render', () => {
    const { result, rerender } = renderHook(() => useTerminal(() => {}))
    const first = result.current.send
    rerender()
    rerender()
    expect(result.current.send).toBe(first)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'

import useConnectPrompt, { shouldPromptConnect } from '../src/features/exchanges/useConnectPrompt.js'

// A signed-in account with no exchange connected is shown the exchanges
// dialog on its own, once a visit, rather than left to find Connect in the
// account menu.

afterEach(cleanup)

describe('when to ask for an exchange', () => {
  it('asks a signed-in account with nothing connected, once the list has answered', () => {
    expect(shouldPromptConnect({ authed: true, known: true, connected: [] })).toBe(true)
  })

  it('does not ask before the list has answered, a guest, or an account already connected', () => {
    expect(shouldPromptConnect({ authed: true, known: false, connected: [] })).toBe(false)
    expect(shouldPromptConnect({ authed: false, known: true, connected: [] })).toBe(false)
    expect(shouldPromptConnect({ authed: true, known: true, connected: ['hyperliquid'] })).toBe(false)
  })
})

describe('the prompt over a visit', () => {
  const run = (initialProps) => {
    const onPrompt = vi.fn()
    const hook = renderHook((p) => useConnectPrompt({ ...p, onPrompt }), { initialProps })
    return { onPrompt, ...hook }
  }

  it('opens the dialog when the list answers empty, and only once', () => {
    const { onPrompt, rerender } = run({ authed: true, known: false, connected: [] })
    expect(onPrompt).not.toHaveBeenCalled()
    rerender({ authed: true, known: true, connected: [] })
    expect(onPrompt).toHaveBeenCalledTimes(1)
    // Shut, and the list read again: the dialog stays shut this visit.
    rerender({ authed: true, known: true, connected: [] })
    expect(onPrompt).toHaveBeenCalledTimes(1)
  })

  it('stays quiet for an account that is connected, even if the key later fails', () => {
    const { onPrompt, rerender } = run({ authed: true, known: true, connected: ['hyperliquid'] })
    rerender({ authed: true, known: true, connected: [] })
    expect(onPrompt).not.toHaveBeenCalled()
  })

  it('asks an account that signs in on a page that was signed out', () => {
    const { onPrompt, rerender } = run({ authed: false, known: false, connected: [] })
    rerender({ authed: true, known: true, connected: [] })
    expect(onPrompt).toHaveBeenCalledTimes(1)
  })
})

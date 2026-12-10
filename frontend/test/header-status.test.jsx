import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Status } from '../src/app/TerminalHeader.jsx'

/**
 * The header's feed status says something only when there is something wrong.
 *
 * A live feed used to read "Live" in green every second the terminal worked.
 * It now draws nothing, and the word, dot and divider appear for the states a
 * trader has to know about: connecting, stale, and the server down.
 */

afterEach(cleanup)

const text = (props) => render(<Status {...props} />).container.textContent

describe('header status', () => {
  it('draws nothing while the feed is live', () => {
    const { container } = render(<Status online silentMs={0} status={{ connected: true }} />)
    expect(container.querySelector('.status')).toBeNull()
  })

  it('says Connecting before the feed has connected', () => {
    expect(text({ online: true, silentMs: 0, status: {} })).toBe('Connecting')
  })

  it('says Server Down when the server is not there', () => {
    expect(text({ online: false, silentMs: 0, status: { connected: true } })).toBe('Server Down')
  })

  it('says how long our own socket has been quiet', () => {
    expect(text({ online: true, silentMs: 12_000, status: { connected: true } })).toBe('Stale 12s')
  })

  it('says how long the venue feed has been quiet', () => {
    expect(text({ online: true, silentMs: 0, status: { connected: true, stale: true, age_ms: 5000 } })).toBe('Stale 5s')
  })
})

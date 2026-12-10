/**
 * The address a page ends up at.
 *
 * The daemon answers index.html for every path it has no file for, so the
 * client renders a page under any address at all. Every path but the
 * profile's is the terminal, and the address bar is corrected to the page's
 * own address, so it never teaches a second name for it.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { usePage, pageFor, PAGES } from '../src/app/router.js'

/** Land on an address the way a fresh page load would. */
function at(url) {
  history.replaceState(null, '', url)
}

const address = () => location.pathname + location.search + location.hash

beforeEach(() => at('/'))

describe('pageFor', () => {
  it('gives every unknown path the terminal', () => {
    expect(pageFor('/')).toBe(PAGES.terminal)
    expect(pageFor('/asdcasdc')).toBe(PAGES.terminal)
    // Addresses from when this was a hosted site land on the terminal too.
    expect(pageFor('/app')).toBe(PAGES.terminal)
    expect(pageFor('/signin')).toBe(PAGES.terminal)
    expect(pageFor('/privacy')).toBe(PAGES.terminal)
  })

  it('knows the profile, whatever its casing', () => {
    expect(pageFor('/profile')).toBe(PAGES.profile)
    expect(pageFor('/Profile/')).toBe(PAGES.profile)
  })
})

describe('usePage corrects the address', () => {
  it('sends an unknown path to the page it actually rendered', () => {
    at('/asdcasdc')
    renderHook(() => usePage())
    expect(address()).toBe('/')
  })

  it('leaves a real address alone', () => {
    at('/profile')
    renderHook(() => usePage())
    expect(address()).toBe('/profile')
  })

  it('takes the casing and the trailing slash out', () => {
    at('/PROFILE/')
    renderHook(() => usePage())
    expect(address()).toBe('/profile')
  })

  it('carries the query and the fragment across', () => {
    at('/app?as=demo#x')
    renderHook(() => usePage())
    expect(address()).toBe('/?as=demo#x')
  })

  it('names the page in the tab', () => {
    at('/profile')
    renderHook(() => usePage())
    expect(document.title).toBe('Profile')
  })
})

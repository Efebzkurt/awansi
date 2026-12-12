import { afterEach, describe, expect, it, vi } from 'vitest'

import { inApp, outsideLink, sendLinksOutside } from '../src/shared/lib/desktop.js'

// In Awansi's own window, a link to another site goes to the reader's
// browser through the daemon; the window's own links stay in it.

const ORIGIN = 'http://127.0.0.1:8787'

function link(href) {
  const a = document.createElement('a')
  a.setAttribute('href', href)
  a.target = '_blank'
  a.textContent = 'go'
  document.body.appendChild(a)
  return a
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('inApp', () => {
  it('is the window only where WebView2 has put chrome.webview', () => {
    expect(inApp({ chrome: { webview: {} } })).toBe(true)
    expect(inApp({ chrome: {} })).toBe(false)
    expect(inApp({})).toBe(false)
  })
})

describe('outsideLink', () => {
  const click = (target, extra = {}) => ({ target, button: 0, defaultPrevented: false, ...extra })

  it('picks out a link to another site, from a click inside it', () => {
    const a = link('https://app.hyperliquid.xyz/trade')
    const inner = document.createElement('span')
    a.appendChild(inner)
    expect(outsideLink(click(inner), ORIGIN)).toBe('https://app.hyperliquid.xyz/trade')
  })

  it('leaves the window its own pages, other kinds of address, and other clicks', () => {
    expect(outsideLink(click(link('/profile')), ORIGIN)).toBe(null)
    expect(outsideLink(click(link(`${ORIGIN}/profile`)), ORIGIN)).toBe(null)
    expect(outsideLink(click(link('mailto:x@example.com')), ORIGIN)).toBe(null)
    expect(outsideLink(click(link('https://x.example'), { button: 1 }), ORIGIN)).toBe(null)
    expect(outsideLink(click(link('https://x.example'), { defaultPrevented: true }), ORIGIN)).toBe(null)
    expect(outsideLink(click(document.body), ORIGIN)).toBe(null)
  })
})

describe('sendLinksOutside', () => {
  it('stops the window opening the page and asks the daemon to, in the browser', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    const stop = sendLinksOutside(document, ORIGIN)
    const a = link('https://hypurrscan.io/address/0xabc')
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    a.dispatchEvent(event)
    stop()

    expect(event.defaultPrevented).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toContain('/api/desktop/open')
    expect(JSON.parse(init.body)).toEqual({ url: 'https://hypurrscan.io/address/0xabc' })
  })

  it('lets the window keep a link of its own', () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const stop = sendLinksOutside(document, ORIGIN)
    const a = link('/profile')
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    a.dispatchEvent(event)
    stop()
    expect(event.defaultPrevented).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})

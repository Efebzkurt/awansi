import { send } from '../api/session.js'

/**
 * Whether this page is in Awansi's own window rather than a browser.
 *
 * The window is a WebView2, which puts `chrome.webview` on every page; no
 * browser does. It has no wallet extensions, and a link it opens itself
 * lands in a bare popup with neither the reader's sign-ins nor their
 * wallet, so in the window both go out to the reader's own browser.
 */
export function inApp(w = typeof window !== 'undefined' ? window : undefined) {
  return Boolean(w?.chrome?.webview)
}

/** Open an address in the reader's own browser, through the daemon. */
export function openOutside(url) {
  return send('/api/desktop/open', { body: { url } })
}

/**
 * The link a click lands on, when it leads to another site: `null` for a
 * link of this page's own, which stays in the window, and for a click with
 * a modifier or not on a link at all.
 */
export function outsideLink(event, origin) {
  if (event.defaultPrevented || event.button !== 0) return null
  const a = event.target?.closest?.('a[href]')
  if (!a) return null
  let to
  try {
    to = new URL(a.getAttribute('href'), origin)
  } catch {
    return null
  }
  if (to.origin === origin || !/^https?:$/.test(to.protocol)) return null
  return to.href
}

/**
 * In the window, send every link to another site to the reader's browser.
 * Listens in the capture phase, so a link's own click handler still runs
 * after, and the window never opens the page itself.
 */
export function sendLinksOutside(doc = document, origin = location.origin) {
  const onClick = (e) => {
    const to = outsideLink(e, origin)
    if (!to) return
    e.preventDefault()
    openOutside(to).catch(() => {})
  }
  doc.addEventListener('click', onClick, true)
  return () => doc.removeEventListener('click', onClick, true)
}

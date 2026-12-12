// The whole router.
//
// Two pages, the terminal and the profile, and no library. A router earns its
// place when routes nest, when they carry parameters, when something needs to
// be lazy; none of that is true here, and the lines below are the entire
// behaviour a dependency would provide.
//
// The server serves index.html for any path it does not have a file for, so a
// deep link and a reload both land on the page they name rather than on a 404.

import { useEffect, useState } from 'react'
import { previewAs } from '../shared/api/session.js'
import { inApp } from '../shared/lib/desktop.js'

/** The pages, by name. Addresses are derived; these are the identity. */
export const PAGES = {
  terminal: 'terminal',
  // The account's own page, reached from the handle in the header's menu.
  profile: 'profile',
}

/** Where a page lives. */
function pathOf(page) {
  return page === PAGES.profile ? '/profile' : '/'
}

/** The address of a page, ready for an href. */
export function href(page) {
  return pathOf(page)
}

const TITLES = {
  [PAGES.terminal]: 'Awansi',
  [PAGES.profile]: 'Profile',
}

/** Name the page in the tab. */
export function title(page) {
  if (typeof document === 'undefined') return
  const name = TITLES[page]
  if (name) document.title = name
}

// Where a navigation is announced. `popstate` covers the back button and
// nothing else: pushState is deliberately silent, so a push has to say so
// itself or the page it left would stay on screen.
const NAVIGATED = 'tb:navigated'

/** Trailing slashes and casing are not routes. */
function normalise(path) {
  const clean = (path || '/').toLowerCase().replace(/\/+$/, '')
  return clean === '' ? '/' : clean
}

/** The path this page is on, kept current through pushes and the back button. */
export function usePath() {
  const [path, setPath] = useState(() => normalise(location.pathname))

  useEffect(() => {
    const sync = () => setPath(normalise(location.pathname))
    window.addEventListener('popstate', sync)
    window.addEventListener(NAVIGATED, sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener(NAVIGATED, sync)
    }
  }, [])

  return path
}

/**
 * Which page a path names. Anything but the profile is the terminal: a 404
 * rendered by the client would be a worse answer than the page the reader
 * almost certainly wanted.
 */
export function pageFor(path) {
  return normalise(path) === '/profile' ? PAGES.profile : PAGES.terminal
}

/**
 * The page to render.
 *
 * An address that is not the page's own, /app from an old bookmark, a typo,
 * a trailing slash, is corrected in place, carrying the query and the
 * fragment, so the address bar never teaches a second name for a page.
 */
export function usePage() {
  const path = usePath()
  const page = pageFor(path)

  useEffect(() => {
    if (location.pathname !== pathOf(page)) {
      history.replaceState(null, '', pathOf(page) + location.search + location.hash)
    }
    title(page)
  }, [page, path])

  return { page }
}

// The dev server's `?as=` preview (shared/api/session.js) carried to the next
// page, so it lasts a walk from the terminal to the profile instead of ending
// at the first click. Its callers ask import.meta.env.DEV themselves, so a
// production build drops it whole.
function keepPreview(to) {
  const as = previewAs()
  if (!as || /[?&]as=/.test(to)) return to
  const [path, hash = ''] = to.split('#')
  return `${path}${path.includes('?') ? '&' : '?'}as=${as}${hash ? `#${hash}` : ''}`
}

/** The address a link to a page carries: href, with the dev preview kept. */
export function linkTo(page) {
  const to = href(page)
  return import.meta.env.DEV ? keepPreview(to) : to
}

/**
 * Open a page in a tab of its own, leaving this one where it is. The profile
 * opens this way from the desk, so the charts and the ticket are not torn down
 * and built again to look at the account. With its opener kept, which is this
 * same site: that is what lets the new tab close itself again, see closeTab.
 *
 * Awansi's own window has no tabs: what it opens is a bare second window, so
 * there the page opens in place, and its way back finds no opener and goes
 * back the ordinary way.
 */
export function openTab(page) {
  if (inApp()) {
    go(page)
    return
  }
  window.open(linkTo(page), '_blank')
}

/**
 * Leave a page that was opened from the desk in a tab of its own by closing
 * that tab, which puts the reader back on the desk that opened it rather than
 * starting a second one. A tab arrived at any other way, typed or
 * bookmarked, has no opener and is not closed: `fallback` runs instead.
 */
export function closeTab(fallback) {
  const from = window.opener
  if (from && !from.closed) {
    window.close()
    if (window.closed) return
  }
  fallback?.()
}

/**
 * Go to a page without reloading. Same-page navigations are dropped rather
 * than pushed, so the back button never takes two presses to do one thing.
 */
export function go(page) {
  const to = href(page)
  if (normalise(to) === normalise(location.pathname)) return
  history.pushState(null, '', import.meta.env.DEV ? keepPreview(to) : to)
  window.dispatchEvent(new Event(NAVIGATED))
  // A new page starts at the top. The browser only does this for real
  // navigations.
  window.scrollTo(0, 0)
}

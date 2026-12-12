import React, { Profiler } from 'react'
import { notePerf } from '../shared/lib/perf.js'
import { createRoot } from 'react-dom/client'
import App from './App'
import { usePhoneQuery } from '../shared/lib/phone.js'
import { usePage, PAGES } from './router.js'
// Self-hosted rather than fetched from a font CDN: the terminal has to draw a
// readable price when the only thing it can reach is the exchange. The numbers
// are Inter's tabular figures. Plus Jakarta Sans is the share card's display
// face, drawn into the image it makes (features/account/SharePosition.jsx).
import '@fontsource-variable/inter'
import '@fontsource-variable/plus-jakarta-sans'
import '../styles/tokens.css'
import '../styles/terminal.css'
import '../styles/account.css'
import '../styles/choices.css'
// Last: a panel that opts into this material is saying it wants this material
// rather than whatever ground it would otherwise have had.
import '../styles/glass.css'
// The ticket and its dialogs on their own raised ground. See there.
import '../styles/ticket-surface.css'
// The phone's arrangement, last, and every rule in it behind data-device="phone" so
// none of it can reach the desk. See shared/lib/phone.js.
import '../styles/phone.css'
import { loadPalette } from '../features/chart/lib/theme.js'
import ErrorBoundary from './ErrorBoundary.jsx'
import { inApp, sendLinksOutside } from '../shared/lib/desktop.js'

// Before the first render, because the chart reads T directly and a repaint is not
// what should be fixing the colours.
loadPalette()

// In Awansi's own window, another site's page opens in the reader's browser.
if (inApp()) sendLinksOutside()

/**
 * Which page this is: the terminal, or the profile, which is a view of the
 * terminal rather than a page beside it. One App for both, so going between
 * them keeps the header, the balances, the live connection and the charts
 * exactly where they were.
 */
function Root() {
  const { page } = usePage()
  // The terminal and the profile lay themselves out for a phone when this
  // says so.
  const phone = usePhoneQuery()
  const app = <App phone={phone} view={page === PAGES.profile ? 'profile' : 'terminal'} />
  // Counted on the dev server, for frontend/perf/probe.js. See shared/lib/perf.js.
  return import.meta.env.DEV ? <Profiler id="terminal" onRender={notePerf}>{app}</Profiler> : app
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* Outside the router rather than inside a page: the failure worth catching
        is a page's own render, and a boundary within the thing that crashed
        catches nothing. */}
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </React.StrictMode>,
)

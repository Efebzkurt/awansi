// What the terminal costs the browser while it sits there.
//
// Pasted into the console of an open terminal (or run through Claude in
// Chrome's javascript tool), it waits for the page to settle, then watches for
// `seconds` and answers with:
//
//   fps         frames the page actually painted per second
//   busyMs      script time inside long animation frames, the main thread
//               the page kept to itself; 8000 over 8 seconds is a pinned core
//   top         the scripts that time went to
//   commitsPerSec, renderMsPerSec
//               on a dev build only: how often React committed the terminal and
//               the render time that cost, from the Profiler in main.jsx. fps and
//               busyMs can be thrown off by a window the browser is throttling;
//               these cannot
//   renders     on a dev build only: how many times each component rendered,
//               read off React's fibers, so "App x50" means the whole tree
//               ran fifty times
//
// It reads; it changes nothing on the page.

(async function probe(seconds = 8, settle = 5) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  await wait(settle * 1000)

  const top = {}
  let busy = 0
  const po = new PerformanceObserver((list) => {
    for (const f of list.getEntries()) {
      for (const s of f.scripts) {
        busy += s.duration
        const k = `${s.invoker} | ${(s.sourceURL || '').replace(location.origin, '')}:${s.sourceFunctionName}`
        top[k] = (top[k] || 0) + s.duration
      }
    }
  })
  po.observe({ type: 'long-animation-frame', buffered: false })

  let frames = 0
  let run = true
  const loop = () => { frames++; if (run) requestAnimationFrame(loop) }
  requestAnimationFrame(loop)

  // React's fibers, on a dev build: every fiber whose render started after the
  // last look rendered since then.
  const rootEl = document.getElementById('root')
  const ck = rootEl && Object.keys(rootEl).find((k) => k.startsWith('__reactContainer$'))
  let host = ck ? rootEl[ck] : null
  while (host && host.tag !== 3) host = host.return
  const fiberRoot = host?.stateNode
  const counts = {}
  const nameOf = (f) => {
    const t = f.type
    if (!t || typeof t === 'string') return null
    return t.displayName || t.name || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name || null
  }
  let last = performance.now()
  const look = () => {
    if (!fiberRoot || fiberRoot.current?.actualStartTime === undefined) return
    const stack = [fiberRoot.current]
    while (stack.length) {
      const f = stack.pop()
      if (f.actualStartTime > last) {
        const n = nameOf(f)
        if (n) counts[n] = (counts[n] || 0) + 1
      }
      if (f.sibling) stack.push(f.sibling)
      if (f.child) stack.push(f.child)
    }
    last = performance.now()
  }

  // The dev build's Profiler totals, see src/shared/lib/perf.js.
  const perf0 = { ...(window.__deskPerf || { commits: 0, renderMs: 0 }) }

  const t0 = performance.now()
  while (performance.now() - t0 < seconds * 1000) {
    await wait(50)
    look()
  }
  run = false
  po.disconnect()
  const perf1 = window.__deskPerf || { commits: 0, renderMs: 0 }

  return JSON.stringify({
    fps: +(frames / seconds).toFixed(1),
    busyMs: Math.round(busy),
    // React's own count of the terminal's commits, and the render time they
    // took, per second. Dev build only; null on a production one.
    commitsPerSec: window.__deskPerf ? +((perf1.commits - perf0.commits) / seconds).toFixed(1) : null,
    renderMsPerSec: window.__deskPerf ? Math.round((perf1.renderMs - perf0.renderMs) / seconds) : null,
    top: Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([k, v]) => `${Math.round(v)}ms ${k}`),
    renders: Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 15)
      .map(([k, v]) => `${k} x${v}`),
  }, null, 1)
})()

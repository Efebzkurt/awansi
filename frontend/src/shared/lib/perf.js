// What rendering the terminal costs, counted on a dev build.
//
// main.jsx wraps the terminal in a React Profiler on the dev server only, and
// every commit it reports lands here, on window.__deskPerf, where
// frontend/perf/probe.js reads it. A count of commits says how often the tree
// ran; the milliseconds say what each run cost. A production build compiles
// the Profiler out and never calls this.

export function notePerf(id, phase, actualMs) {
  if (typeof window === 'undefined') return
  const p = window.__deskPerf || (window.__deskPerf = { commits: 0, renderMs: 0 })
  p.commits += 1
  p.renderMs += actualMs
}

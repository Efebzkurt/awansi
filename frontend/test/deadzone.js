/**
 * Names read while a component renders, before the const that declares them.
 *
 * A temporal dead zone in a React component does not look like one. There is no
 * obvious "use before define": the read is in a hook's argument list, or a
 * dependency array, or a useMemo body, and the const is fifty lines further
 * down where it has always been. All three of those run during render, so the
 * result is "Cannot access 'ke' before initialization", the error boundary, and
 * a terminal that draws nothing.
 *
 * This happened three times while App.jsx was being split into hooks, and
 * shipped twice, so it is checked now.
 *
 * Why not eslint's no-use-before-define: it reports 315 of these in this
 * codebase and nearly all are fine. It cannot tell a body that runs now from a
 * function body that runs on a click, and forward references of the second kind
 * are all over this code. The distinction is the whole check, so the check is
 * written to it.
 *
 * Crude on purpose, regex over source, no parser. It has to be right about
 * which regions run eagerly, and it does not have to understand JavaScript.
 */

// The hooks whose function argument does NOT run during render. Their
// dependency arrays still do, and are checked separately below.
const LAZY = /use(Callback|Effect|LayoutEffect)\(/

// Where each const at the component's own indentation is declared.
//
// Multi-line destructures count, and they are the ones that matter: everything
// these hooks hand back arrives through one. A const at deeper indentation is a
// local inside a callback, and a name that shadows one is not a dead zone.
export function declarations(lines, indent) {
  const pad = ' '.repeat(indent)
  const open = new RegExp(`^${pad}const \\{\\s*$`)
  const close = new RegExp(`^${pad}\\}\\s*=`)
  const one = new RegExp(`^${pad}const \\{?\\s*([^}=]+?)\\s*\\}?\\s*=`)
  const arr = new RegExp(`^${pad}const \\[([^\\]]+)\\]\\s*=`)

  const at = new Map()
  const take = (raw, line) => {
    const n = raw.split(':').pop().trim().replace(/[^\w$]/g, '')
    if (/^[A-Za-z_$][\w$]*$/.test(n) && !at.has(n)) at.set(n, line)
  }

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > pad.length && lines[i][pad.length] === ' ') continue

    if (open.test(lines[i])) {
      let j = i + 1
      const names = []
      while (j < lines.length && !close.test(lines[j])) { names.push(lines[j]); j++ }
      // The whole destructure exists only once its closing line has run.
      for (const raw of names.join(',').split(',')) take(raw, j + 1)
      i = j
      continue
    }
    const m = lines[i].match(one) || lines[i].match(arr)
    if (!m) continue
    for (const raw of m[1].split(',')) take(raw, i + 1)
  }
  return at
}

// The line ranges evaluated while the component renders.
export function eagerRegions(lines) {
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const isHookCall = /=\s*use[A-Z][\w$]*\(/.test(lines[i]) || /^\s*use[A-Z][\w$]*\(/.test(lines[i])
    if (/^\s*\}?,?\s*\[.*\]\)\s*$/.test(lines[i])) { out.push({ from: i, to: i }); continue }
    if (!isHookCall || LAZY.test(lines[i])) continue

    // Follow the call to its closing bracket, so a multi-line memo body or
    // argument object is one region.
    let depth = 0
    let j = i
    do {
      depth += (lines[j].match(/[({[]/g) || []).length
      depth -= (lines[j].match(/[)}\]]/g) || []).length
      j++
    } while (depth > 0 && j < lines.length && j < i + 80)
    out.push({ from: i, to: j - 1 })
    i = j - 1
  }
  return out
}

/** Every read-before-it-exists in one file's source. */
export function deadZones(source, indent = 2, label = 'source') {
  const lines = source.split('\n')
  const at = declarations(lines, indent)
  const found = []

  for (const region of eagerRegions(lines)) {
    const body = lines.slice(region.from, region.to + 1).join('\n')
    for (let i = region.from; i <= region.to; i++) {
      // A name after a single dot is a property, `oscKeys.map(` reads nothing
      // called map. A spread's three dots are still a read.
      const names = [...lines[i].matchAll(/[A-Za-z_$][\w$]*/g)]
        .filter((m) => lines[i][m.index - 1] !== '.' || lines[i].slice(m.index - 3, m.index) === '...')
        .map((m) => m[0])
      for (const n of new Set(names)) {
        const declared = at.get(n)
        // Declared inside the region itself is the const the region belongs to.
        if (!declared || declared <= region.to + 1) continue
        // A local of the same name inside the region shadows the one below, so
        // the read is of the local and there is no dead zone. Crude, and it can
        // only ever hide a fault rather than invent one.
        if (new RegExp(`\\b(const|let|var|function)\\s+${n}\\b`).test(body)) continue
        found.push(`${label}:${i + 1} reads "${n}", declared at line ${declared}`)
      }
    }
  }
  return found
}

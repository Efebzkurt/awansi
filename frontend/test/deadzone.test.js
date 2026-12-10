/**
 * Nothing in a component may read a const that is declared below it.
 *
 * Two halves: the check itself, held to the three faults it exists for, and the
 * real files, held to being clean.
 *
 * The three are not hypothetical. Splitting App.jsx into hooks moved the consts
 * that hold its state, and each time something further up the component was
 * left reading one, a hook's argument, a dependency array, a useMemo body.
 * All three run during render. Two of them shipped, and what the user got was
 * "Cannot access 'ke' before initialization" and a page of text where the
 * terminal should be. See lib/deadzone.js for why eslint does not cover this.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { deadZones } from './deadzone.js'

// --- the three faults, as they actually appeared ------------------------------

describe('the check catches what it is for', () => {
  // 1.3.0. useSeries is handed setBuild, and setBuild was declared where it had
  // always been, further down. A hook's arguments are evaluated during render.
  it('an argument handed to a hook called above the const', () => {
    const src = [
      'function App() {',
      '  const { online } = useSeries({ account, setBuild })',
      '  const [build, setBuild] = useState("")',
      '}',
    ].join('\n')
    expect(deadZones(src)).toContainEqual(expect.stringContaining('reads "setBuild"'))
  })

  // 1.3.1. A dependency array naming three setters that a hook below it returns.
  // The file already warned about this shape, on another callback.
  it('a dependency array naming a const from further down', () => {
    const src = [
      'function App() {',
      '  const applyWorkspace = useCallback((doc) => {',
      '    setColours(doc.colours)',
      '  }, [setColours])',
      '  const {',
      '    colours, setColours,',
      '  } = usePanePrefs(activeSlot)',
      '}',
    ].join('\n')
    expect(deadZones(src)).toContainEqual(expect.stringContaining('reads "setColours"'))
  })

  // 1.3.2. A useMemo body, which runs immediately, reading three names a hook
  // 115 lines below it returns.
  it('a useMemo body reading a hook called below it', () => {
    const src = [
      'function App() {',
      '  const workspace = useMemo(() => ({',
      '    colours,',
      '    indicators: indByPane,',
      '  }), [colours, indByPane])',
      '  const {',
      '    indByPane, colours,',
      '  } = usePanePrefs(activeSlot)',
      '}',
    ].join('\n')
    expect(deadZones(src)).toContainEqual(expect.stringContaining('reads "colours"'))
  })
})

// --- and does not cry wolf ----------------------------------------------------

describe('the check leaves ordinary forward references alone', () => {
  // The distinction the whole thing is about: this body runs on a click.
  it('a useCallback body reading a const from further down', () => {
    const src = [
      'function App() {',
      '  const send = useCallback(() => {',
      '    loadOlder(1)',
      '  }, [])',
      '  const loadOlder = useCallback((id) => id, [])',
      '}',
    ].join('\n')
    expect(deadZones(src)).toEqual([])
  })

  it('a plain function calling something declared later', () => {
    const src = [
      'function App() {',
      '  const pairedTf = (pane) => rangeTfFor(pane.symbol)',
      '  const rangeTfFor = (symbol) => symbol',
      '}',
    ].join('\n')
    expect(deadZones(src)).toEqual([])
  })

  // A local inside a callback that happens to share a name with something
  // below is not a dead zone.
  it('a local inside a callback that shadows a later name', () => {
    const src = [
      'function App() {',
      '  const first = useMemo(() => {',
      '    const s = 1',
      '    return s',
      '  }, [])',
      '  const s = 2',
      '}',
    ].join('\n')
    expect(deadZones(src)).toEqual([])
  })

  // Chart.jsx maps its oscillators into panes above the const called map. A
  // property of the same name is not the const.
  it('a property that shares its name with a later const', () => {
    const src = [
      'function Chart() {',
      '  const rects = useMemo(() => keys.map((k) => k), [keys])',
      '  const map = useChartMap({ rects })',
      '}',
    ].join('\n')
    expect(deadZones(src)).toEqual([])
  })

  it('but a spread of it is still a read', () => {
    const src = [
      'function Chart() {',
      '  const rects = useMemo(() => ({ ...map }), [])',
      '  const map = useChartMap({})',
      '}',
    ].join('\n')
    expect(deadZones(src)).toContainEqual(expect.stringContaining('reads "map"'))
  })
})

// --- the files themselves -----------------------------------------------------

// App.jsx indents its component body by two; the hooks were dedented on the way
// out of it and indent by none.
const FILES = [
  ['src/app/App.jsx', 2],
  ['src/app/hooks/usePaneLayout.js', 2],
  ['src/app/hooks/useTicketFigures.js', 2],
  ['src/features/market/useSeries.js', 0],
  ['src/features/ticket/useTicket.js', 0],
  ['src/features/ticket/useTicketState.js', 0],
  ['src/features/ticket/useLevelEdits.js', 0],
  ['src/features/ticket/useFire.js', 0],
  ['src/features/account/useAccount.js', 2],
  ['src/features/account/useOrderActions.js', 2],
  ['src/features/account/useVenueSettings.js', 2],
  ['src/features/chart/lib/usePanePrefs.js', 0],
  ['src/features/chart/lib/useDrawings.js', 0],
  ['src/features/chart/engine/useChartPointer.js', 0],
  ['src/features/chart/Chart.jsx', 2],
  ['src/features/chart/engine/useCanvasSize.js', 0],
  ['src/features/chart/engine/useScales.js', 0],
  ['src/features/chart/engine/useChartMap.js', 0],
  ['src/features/chart/engine/useHitTests.js', 0],
  ['src/features/chart/engine/useLevelSizing.js', 0],
  ['src/features/chart/engine/useChartKeys.js', 0],
]

describe('nothing is read before it exists', () => {
  for (const [file, indent] of FILES) {
    it(file, () => {
      const found = deadZones(readFileSync(file, 'utf8'), indent, file)
      expect(found, found.join('\n')).toEqual([])
    })
  }
})

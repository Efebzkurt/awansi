/**
 * What prepending a page of history must never do.
 *
 * Run with `node --experimental-strip-types frontend/test/series.check.mjs`.
 *
 * The series is addressed by bar index, so splicing history onto the front
 * moves every index in it. This checks the two things that would put a wrong
 * price on the chart: that no existing bar's numbers change, and that the bar
 * marked as forming is still the same candle after the shift. The rest of the
 * cases are the ways a venue or a race can hand us a page we must refuse.
 */
import { fromHistory, applyBar, prepend, barTime, lastClose } from '../src/features/market/series.ts'

let failures = 0
let checks = 0

function check(name, pass, detail = '') {
  checks++
  if (pass) {
    console.log(`ok   ${name}`)
    return
  }
  failures++
  console.log(`FAIL ${name} ${detail}`)
}

const STEP = 300000 // 5m
const T0 = 1700000000000 - (1700000000000 % STEP)

/** A page of bars, oldest first, starting at `from`. */
function page(from, count, base = 100) {
  const out = []
  for (let i = 0; i < count; i++) {
    const px = base + i
    out.push({
      t: from + i * STEP,
      o: px,
      h: px + 2,
      l: px - 2,
      c: px + 1,
      v: 10 + i,
      q: (10 + i) * px,
      n: 5,
      partial: false,
    })
  }
  return out
}

// The series as it stands: one page of history, then a live bar folded on.
const live = page(T0, 50, 500)
let s = fromHistory(live, STEP, 'BTCUSDT')
s = applyBar(s, {
  t: T0 + 50 * STEP, o: 550, h: 552, l: 548, c: 551, v: 3, q: 1653, n: 2, partial: false,
}, false)

check('the forming bar is the last one', s.formingIndex === 51 - 1, `got ${s.formingIndex}`)

// Every number in the series before the splice, by time rather than by index,
// which is the point: the index is what is about to change.
const before = new Map()
for (let i = 0; i < s.n; i++) {
  before.set(barTime(s, i), [s.open[i], s.high[i], s.low[i], s.close[i], s.volume[i], s.turnover[i]])
}
const formingTimeBefore = barTime(s, s.formingIndex)
const lastCloseBefore = lastClose(s)

// ---- the good case ---------------------------------------------------------

const older = page(T0 - 40 * STEP, 40, 300)
const grown = prepend(s, older, STEP, 'BTCUSDT')

check('the series grew by exactly the page', grown.n === s.n + 40, `got ${grown.n} from ${s.n}`)
check('t0 moved back by exactly the page', grown.t0 === T0 - 40 * STEP, `got ${grown.t0}`)

{
  let moved = 0
  let wrong = 0
  for (let i = 0; i < grown.n; i++) {
    const t = barTime(grown, i)
    const was = before.get(t)
    if (!was) continue
    moved++
    const now = [
      grown.open[i], grown.high[i], grown.low[i],
      grown.close[i], grown.volume[i], grown.turnover[i],
    ]
    for (let k = 0; k < was.length; k++) if (was[k] !== now[k]) wrong++
  }
  check('every existing bar kept its own numbers at its own time',
    moved === before.size && wrong === 0, `${moved}/${before.size} found, ${wrong} changed`)
}

{
  const t = barTime(grown, grown.formingIndex)
  check('the forming bar is still the same candle', t === formingTimeBefore,
    `was ${formingTimeBefore} now ${t}`)
  check('the last close did not move', lastClose(grown) === lastCloseBefore,
    `was ${lastCloseBefore} now ${lastClose(grown)}`)
}

{
  // The page's own bars landed where their timestamps say.
  let wrong = 0
  for (const b of older) {
    const i = Math.round((b.t - grown.t0) / STEP)
    if (grown.open[i] !== b.o || grown.close[i] !== b.c
      || grown.high[i] !== b.h || grown.low[i] !== b.l) wrong++
  }
  check('the page landed on its own timestamps', wrong === 0, `${wrong} bars misplaced`)
}

// A second page, onto the already-grown series.
{
  const older2 = page(T0 - 80 * STEP, 40, 200)
  const twice = prepend(grown, older2, STEP, 'BTCUSDT')
  check('a second page prepends too', twice.n === grown.n + 40, `got ${twice.n}`)
  check('and the forming bar survives that as well',
    barTime(twice, twice.formingIndex) === formingTimeBefore)
}

// ---- everything that must be refused ---------------------------------------

const same = (a, b) => a.n === b.n && a.t0 === b.t0 && a.formingIndex === b.formingIndex

check('a page of the wrong symbol is refused',
  same(prepend(s, older, STEP, 'ETHUSDT'), s))

check('a page at the wrong step is refused',
  same(prepend(s, page(T0 - 40 * 60000, 40, 300), 60000, 'BTCUSDT'), s))

check('a page off the timestamp grid is refused',
  same(prepend(s, page(T0 - 40 * STEP + 7, 40, 300), STEP, 'BTCUSDT'), s))

check('a page of what we already hold is refused',
  same(prepend(s, live, STEP, 'BTCUSDT'), s))

check('a page newer than the series is refused',
  same(prepend(s, page(T0 + 100 * STEP, 40, 900), STEP, 'BTCUSDT'), s))

check('an empty page is refused', same(prepend(s, [], STEP, 'BTCUSDT'), s))

{
  // The dangerous one: a venue that ignored the paging parameters and answered
  // with the present. The overlapping bars must not be written over the live
  // ones, and what remains must still be older than the series.
  const mixed = [...page(T0 - 10 * STEP, 10, 400), ...live]
  const out = prepend(s, mixed, STEP, 'BTCUSDT')
  let wrong = 0
  for (const [t, was] of before) {
    const i = Math.round((t - out.t0) / STEP)
    const now = [out.open[i], out.high[i], out.low[i], out.close[i], out.volume[i], out.turnover[i]]
    for (let k = 0; k < was.length; k++) if (was[k] !== now[k]) wrong++
  }
  check('a page overlapping the present leaves the present alone',
    out.n === s.n + 10 && wrong === 0, `n=${out.n} changed=${wrong}`)
}

{
  // A hole in the middle of a page is filled flat, never as a candle at zero,
  // because a zero would drag the whole price scale to it.
  const holed = page(T0 - 20 * STEP, 20, 300).filter((_, i) => i !== 10)
  const out = prepend(s, holed, STEP, 'BTCUSDT')
  const i = Math.round((T0 - 10 * STEP - out.t0) / STEP)
  check('a gap in a page is filled flat rather than at zero',
    out.close[i] > 0 && out.open[i] === out.close[i], `got o=${out.open[i]} c=${out.close[i]}`)
}

{
  // Live bars keep folding onto the right index after a prepend.
  const after = applyBar(grown, {
    t: formingTimeBefore, o: 550, h: 560, l: 545, c: 559, v: 9, q: 5031, n: 4, partial: false,
  }, true)
  const i = Math.round((formingTimeBefore - after.t0) / STEP)
  check('a live update after a prepend lands on the right bar',
    after.close[i] === 559 && after.high[i] === 560, `got ${after.close[i]}`)
  check('and closing it clears the forming marker', after.formingIndex === null,
    `got ${after.formingIndex}`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)

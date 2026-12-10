/**
 * A second opinion on every indicator in features/chart/lib/indicators.js.
 *
 * Run with `node frontend/test/indicators.check.mjs`.
 *
 * There is no test runner in this project, and adding one to check arithmetic
 * would be a bigger change than the arithmetic. What this does instead is the
 * part that actually catches errors: every function is computed a second time
 * here, from its definition, in the slowest and most obvious way, nested
 * loops, no shared helpers, nothing imported from the module under test, and
 * the two are compared bar by bar on a series with awkward shapes in it.
 *
 * A formula copied wrongly into both places would still pass, so the naive
 * versions are written from the definition rather than from the source next
 * door, and the fixtures at the end are hand-computed.
 */
import * as ind from '../src/features/chart/lib/indicators.js'

let failures = 0
let checks = 0

const EPS = 1e-9

function near(a, b, eps = EPS) {
  if (Number.isNaN(a) && Number.isNaN(b)) return true
  if (!isFinite(a) || !isFinite(b)) return Number.isNaN(a) === Number.isNaN(b)
  return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b))
}

function same(name, got, want, eps = EPS) {
  checks++
  const n = Math.max(got.length, want.length)
  for (let i = 0; i < n; i++) {
    const g = got[i]
    const w = want[i]
    const bothBlank = !isFinite(g) && !isFinite(w)
    if (bothBlank) continue
    if (!near(g, w, eps)) {
      failures++
      console.log(`FAIL ${name}: bar ${i} got ${g} want ${w}`)
      return
    }
  }
  console.log(`ok   ${name}`)
}

function check(name, pass, detail = '') {
  checks++
  if (pass) {
    console.log(`ok   ${name}`)
    return
  }
  failures++
  console.log(`FAIL ${name} ${detail}`)
}

// ---- the series ------------------------------------------------------------
//
// Deterministic, and deliberately not smooth: a trend, a shock, a flat stretch
// where ranges collapse to nothing, and a fall. The flat stretch is what catches
// division by a zero range, which is where several of these go wrong.
const n = 120
const high = new Float64Array(n)
const low = new Float64Array(n)
const close = new Float64Array(n)
const open = new Float64Array(n)
const volume = new Float64Array(n)

let px = 100
for (let i = 0; i < n; i++) {
  const wave = Math.sin(i / 7) * 2 + Math.cos(i / 3) * 0.7
  if (i === 60) px += 12 // a shock
  else if (i > 80 && i < 90) px += 0 // flat
  else px += wave * 0.35 + (i < 60 ? 0.18 : -0.22)

  close[i] = px
  open[i] = px - wave * 0.1
  const span = i > 80 && i < 90 ? 0 : Math.abs(wave) * 0.6 + 0.15
  high[i] = Math.max(open[i], close[i]) + span
  low[i] = Math.min(open[i], close[i]) - span
  volume[i] = 100 + (i % 13) * 9 + (i === 60 ? 900 : 0)
}

// ---- naive references ------------------------------------------------------

const nan = () => new Float64Array(n).fill(NaN)

// Both of these begin at the first bar that is a number, which is the rule the
// module states: these averages are chained onto each other's output and that
// output starts with NaNs. It is written out here rather than imported, but it
// is the same rule, so the fixtures at the end are what stand behind it.
function firstReal(src) {
  for (let i = 0; i < n; i++) if (isFinite(src[i])) return i
  return -1
}

function naiveSma(src, p) {
  const out = nan()
  const from = firstReal(src)
  if (from < 0) return out
  for (let i = from + p - 1; i < n; i++) {
    let s = 0
    for (let k = 0; k < p; k++) s += src[i - k]
    out[i] = s / p
  }
  return out
}

function naiveEma(src, p) {
  const out = nan()
  const from = firstReal(src)
  if (from < 0 || n - from < p) return out
  const a = 2 / (p + 1)
  let seed = 0
  for (let i = from; i < from + p; i++) seed += src[i]
  out[from + p - 1] = seed / p
  for (let i = from + p; i < n; i++) out[i] = src[i] * a + out[i - 1] * (1 - a)
  return out
}

function naiveWma(src, p) {
  const out = nan()
  for (let i = p - 1; i < n; i++) {
    let num = 0
    let den = 0
    for (let k = 0; k < p; k++) {
      const w = p - k
      num += src[i - k] * w
      den += w
    }
    out[i] = num / den
  }
  return out
}

function naiveRma(src, p) {
  const out = nan()
  let seed = 0
  for (let i = 0; i < p; i++) seed += src[i]
  out[p - 1] = seed / p
  for (let i = p; i < n; i++) out[i] = out[i - 1] + (src[i] - out[i - 1]) / p
  return out
}

function naiveTr() {
  const out = nan()
  out[0] = high[0] - low[0]
  for (let i = 1; i < n; i++) {
    const a = high[i] - low[i]
    const b = Math.abs(high[i] - close[i - 1])
    const c = Math.abs(low[i] - close[i - 1])
    out[i] = Math.max(a, Math.max(b, c))
  }
  return out
}

// ---- the comparisons -------------------------------------------------------

same('wma', ind.wma(close, n, 9), naiveWma(close, 9))
same('rma', ind.rma(close, n, 14), naiveRma(close, 14))
same('trueRange', ind.trueRange(high, low, close, n), naiveTr())
same('atr', ind.atr(high, low, close, n, 14), naiveRma(naiveTr(), 14))

{
  const p = 16
  const half = Math.floor(p / 2)
  const root = Math.floor(Math.sqrt(p))
  const raw = nan()
  const f = naiveWma(close, half)
  const s = naiveWma(close, p)
  for (let i = 0; i < n; i++) {
    if (isFinite(f[i]) && isFinite(s[i])) raw[i] = 2 * f[i] - s[i]
  }
  const want = nan()
  for (let i = p - 1 + root - 1; i < n; i++) {
    let num = 0
    let den = 0
    for (let k = 0; k < root; k++) {
      num += raw[i - k] * (root - k)
      den += root - k
    }
    want[i] = num / den
  }
  same('hma', ind.hma(close, n, p), want)
}

{
  const e1 = naiveEma(close, 12)
  const e2 = naiveEma(e1, 12)
  const e3 = naiveEma(e2, 12)
  const wantD = nan()
  const wantT = nan()
  for (let i = 0; i < n; i++) {
    if (isFinite(e2[i])) wantD[i] = 2 * e1[i] - e2[i]
    if (isFinite(e3[i])) wantT[i] = 3 * e1[i] - 3 * e2[i] + e3[i]
  }
  same('dema', ind.dema(close, n, 12), wantD)
  same('tema', ind.tema(close, n, 12), wantT)
}

{
  const p = 14
  const plusDM = new Float64Array(n)
  const minusDM = new Float64Array(n)
  for (let i = 1; i < n; i++) {
    const up = high[i] - high[i - 1]
    const dn = low[i - 1] - low[i]
    plusDM[i] = up > dn && up > 0 ? up : 0
    minusDM[i] = dn > up && dn > 0 ? dn : 0
  }
  const trN = naiveRma(naiveTr(), p)
  const pN = naiveRma(plusDM, p)
  const mN = naiveRma(minusDM, p)
  const wantP = nan()
  const wantM = nan()
  const dx = nan()
  for (let i = 0; i < n; i++) {
    if (!isFinite(trN[i]) || trN[i] === 0) continue
    wantP[i] = (100 * pN[i]) / trN[i]
    wantM[i] = (100 * mN[i]) / trN[i]
    const sum = wantP[i] + wantM[i]
    if (sum > 0) dx[i] = (100 * Math.abs(wantP[i] - wantM[i])) / sum
  }
  const wantAdx = nan()
  let seen = 0
  let acc = 0
  let started = -1
  for (let i = 0; i < n; i++) {
    if (!isFinite(dx[i])) continue
    if (started < 0) {
      acc += dx[i]
      seen++
      if (seen === p) {
        wantAdx[i] = acc / p
        started = i
      }
      continue
    }
    wantAdx[i] = (wantAdx[i - 1] * (p - 1) + dx[i]) / p
  }
  const got = ind.dmi(high, low, close, n, p)
  same('dmi +DI', got.plusDI, wantP)
  same('dmi -DI', got.minusDI, wantM)
  same('dmi ADX', got.adx, wantAdx)
}

{
  const p = 20
  const want = nan()
  for (let i = p - 1; i < n; i++) {
    let mean = 0
    for (let k = 0; k < p; k++) mean += (high[i - k] + low[i - k] + close[i - k]) / 3
    mean /= p
    let mad = 0
    for (let k = 0; k < p; k++) mad += Math.abs((high[i - k] + low[i - k] + close[i - k]) / 3 - mean)
    mad /= p
    const tp = (high[i] + low[i] + close[i]) / 3
    want[i] = mad === 0 ? 0 : (tp - mean) / (0.015 * mad)
  }
  same('cci', ind.cci(high, low, close, n, p), want)
}

{
  const want = nan()
  const f = naiveSma(
    Float64Array.from({ length: n }, (_, i) => (high[i] + low[i]) / 2), 5,
  )
  const s = naiveSma(
    Float64Array.from({ length: n }, (_, i) => (high[i] + low[i]) / 2), 34,
  )
  for (let i = 0; i < n; i++) if (isFinite(s[i])) want[i] = f[i] - s[i]
  same('awesome', ind.awesome(high, low, n), want)
}

{
  const e3 = naiveEma(naiveEma(naiveEma(close, 18), 18), 18)
  const want = nan()
  for (let i = 1; i < n; i++) {
    if (!isFinite(e3[i - 1]) || e3[i - 1] === 0) continue
    want[i] = (100 * (e3[i] - e3[i - 1])) / e3[i - 1]
  }
  same('trix', ind.trix(close, n, 18), want)
}

{
  const want = nan()
  for (let i = 10; i < n; i++) want[i] = close[i] - close[i - 10]
  same('momentum', ind.momentum(close, n, 10), want)
}

{
  const p = 20
  const want = nan()
  for (let i = p - 1; i < n; i++) {
    let mean = 0
    for (let k = 0; k < p; k++) mean += close[i - k]
    mean /= p
    let acc = 0
    for (let k = 0; k < p; k++) acc += (close[i - k] - mean) ** 2
    want[i] = Math.sqrt(acc / p)
  }
  same('stdev', ind.stdev(close, n, p), want)
}

{
  const p = 14
  const tr = naiveTr()
  const wantP = nan()
  const wantM = nan()
  for (let i = p; i < n; i++) {
    let sp = 0
    let sm = 0
    let st = 0
    for (let k = 0; k < p; k++) {
      sp += Math.abs(high[i - k] - low[i - k - 1])
      sm += Math.abs(low[i - k] - high[i - k - 1])
      st += tr[i - k]
    }
    if (st > 0) {
      wantP[i] = sp / st
      wantM[i] = sm / st
    }
  }
  const got = ind.vortex(high, low, close, n, p)
  same('vortex +VI', got.plus, wantP)
  same('vortex -VI', got.minus, wantM)
}

{
  const p = 14
  const tr = naiveTr()
  const want = nan()
  for (let i = p - 1; i < n; i++) {
    let sum = 0
    let hi = -Infinity
    let lo = Infinity
    for (let k = 0; k < p; k++) {
      sum += tr[i - k]
      hi = Math.max(hi, high[i - k])
      lo = Math.min(lo, low[i - k])
    }
    if (hi - lo > 0 && sum > 0) want[i] = (100 * Math.log10(sum / (hi - lo))) / Math.log10(p)
  }
  same('choppiness', ind.choppiness(high, low, close, n, p), want)
}

{
  const want = nan()
  let acc = 0
  for (let i = 0; i < n; i++) {
    const r = high[i] - low[i]
    if (r > 0) acc += ((2 * close[i] - low[i] - high[i]) / r) * volume[i]
    want[i] = acc
  }
  same('accDist', ind.accDist(high, low, close, volume, n), want)
}

{
  const want = nan()
  let acc = 0
  want[0] = 0
  for (let i = 1; i < n; i++) {
    acc += (volume[i] * (close[i] - close[i - 1])) / close[i - 1]
    want[i] = acc
  }
  same('pvt', ind.pvt(close, volume, n), want)
}

{
  const raw = nan()
  for (let i = 1; i < n; i++) {
    const r = high[i] - low[i]
    if (!(r > 0) || !(volume[i] > 0)) {
      raw[i] = 0
      continue
    }
    const move = (high[i] + low[i]) / 2 - (high[i - 1] + low[i - 1]) / 2
    raw[i] = (move * r) / (volume[i] / 1e6)
  }
  same('easeOfMovement', ind.easeOfMovement(high, low, volume, n, 14), naiveSma(raw, 14))
}

{
  const f = naiveEma(volume, 5)
  const s = naiveEma(volume, 10)
  const want = nan()
  for (let i = 0; i < n; i++) {
    if (isFinite(s[i]) && s[i] !== 0) want[i] = (100 * (f[i] - s[i])) / s[i]
  }
  same('volumeOsc', ind.volumeOsc(volume, n, 5, 10), want)
}

{
  const raw = nan()
  for (let i = 1; i < n; i++) raw[i] = (close[i] - close[i - 1]) * volume[i]
  same('forceIndex', ind.forceIndex(close, volume, n, 13), naiveEma(raw, 13))
}

{
  const mid = naiveEma(close, 20)
  const a = naiveRma(naiveTr(), 10)
  const up = nan()
  const lo = nan()
  for (let i = 0; i < n; i++) {
    if (!isFinite(mid[i]) || !isFinite(a[i])) continue
    up[i] = mid[i] + 2 * a[i]
    lo[i] = mid[i] - 2 * a[i]
  }
  const got = ind.keltner(high, low, close, n, 20, 2, 10)
  same('keltner mid', got.mid, mid)
  same('keltner upper', got.up, up)
  same('keltner lower', got.lo, lo)
}

// Supertrend has no closed form to compare against, so its invariants are
// checked instead: the stop is always on the far side of the close from the
// trend, the direction only changes when the close is through a band, and the
// band never loosens while a trend holds.
{
  const st = ind.superTrend(high, low, close, n, 10, 3)
  let sideOk = true
  let ratchetOk = true
  for (let i = 1; i < n; i++) {
    if (!isFinite(st.line[i]) || !isFinite(st.line[i - 1])) continue
    if (st.dir[i] === 1 && st.line[i] > close[i]) sideOk = false
    if (st.dir[i] === -1 && st.line[i] < close[i]) sideOk = false
    if (st.dir[i] === st.dir[i - 1]) {
      if (st.dir[i] === 1 && st.line[i] < st.line[i - 1] - 1e-9) ratchetOk = false
      if (st.dir[i] === -1 && st.line[i] > st.line[i - 1] + 1e-9) ratchetOk = false
    }
  }
  check('superTrend stop is behind price', sideOk)
  check('superTrend only tightens within a trend', ratchetOk)
  check('superTrend flips at least once on this series',
    new Set([...st.dir].filter(isFinite)).size === 2)
}

// ---- hand-computed fixtures ------------------------------------------------
//
// Small enough to do on paper, which is the only check that catches a formula
// that is wrong in the same way in both implementations above.
{
  const src = Float64Array.from([1, 2, 3, 4, 5])
  const got = ind.wma(src, 5, 3)
  // (3x3 + 2x2 + 1x1) / 6 = 14/6
  check('wma fixture', near(got[2], 14 / 6), `got ${got[2]}`)
  // (5x3 + 4x2 + 3x1) / 6 = 26/6
  check('wma fixture 2', near(got[4], 26 / 6), `got ${got[4]}`)
}

{
  const flat = new Float64Array(20).fill(7)
  const got = ind.rma(flat, 20, 5)
  check('rma of a constant is the constant', near(got[19], 7), `got ${got[19]}`)
}

{
  // Every bar the same size and no gaps: the true range is the bar, and the ATR
  // of it is the bar.
  const h = new Float64Array(30)
  const l = new Float64Array(30)
  const c = new Float64Array(30)
  for (let i = 0; i < 30; i++) {
    h[i] = 102
    l[i] = 100
    c[i] = 101
  }
  const got = ind.atr(h, l, c, 30, 14)
  check('atr of identical bars is the range', near(got[29], 2), `got ${got[29]}`)
}

{
  // A window with no movement at all: CCI's deviation is zero and the reading is
  // zero rather than a division by it.
  const h = new Float64Array(30).fill(10)
  const l = new Float64Array(30).fill(10)
  const c = new Float64Array(30).fill(10)
  const got = ind.cci(h, l, c, 30, 20)
  check('cci of a flat window is zero', got[29] === 0, `got ${got[29]}`)
}

{
  // Choppiness of a straight line: the range is covered exactly once, so the
  // reading is at its floor rather than NaN.
  const h = new Float64Array(30)
  const l = new Float64Array(30)
  const c = new Float64Array(30)
  for (let i = 0; i < 30; i++) {
    c[i] = 100 + i
    h[i] = c[i]
    l[i] = c[i] - 1
  }
  // A straight line covers its range exactly once, so the sum of true range and
  // the range itself are the same number and the index sits on its floor. Zero
  // is the right answer here, and getting anything else would mean the true
  // range had picked up movement the series does not have.
  const got = ind.choppiness(h, l, c, 30, 14)
  check('choppiness of a ramp is at its floor', got[29] === 0, `got ${got[29]}`)
}

// ---- the window-only batch -------------------------------------------------
//
// LSMA through the mean-centred slope rather than the normal equations the
// module solves; Aroon through indexOf on the window, which is oldest-first by
// its own definition; the ultimate oscillator and CMO with every bar's terms
// recomputed inside the window rather than kept in an array.
{
  const p = 25
  const want = nan()
  for (let i = p - 1; i < n; i++) {
    const xm = (p - 1) / 2
    let ym = 0
    for (let x = 0; x < p; x++) ym += close[i - p + 1 + x]
    ym /= p
    let num = 0
    let den = 0
    for (let x = 0; x < p; x++) {
      num += (x - xm) * (close[i - p + 1 + x] - ym)
      den += (x - xm) * (x - xm)
    }
    want[i] = ym + (num / den) * (p - 1 - xm)
  }
  same('lsma', ind.lsma(close, n, p), want, 1e-8)
  same('lsma via movingAverage', ind.movingAverage('lsma', close, n, p), want, 1e-8)
}

{
  const p = 14
  const up = nan()
  const down = nan()
  for (let i = p; i < n; i++) {
    const hs = Array.from(high.slice(i - p, i + 1))
    const ls = Array.from(low.slice(i - p, i + 1))
    const hiAgo = p - hs.indexOf(Math.max(...hs))
    const loAgo = p - ls.indexOf(Math.min(...ls))
    up[i] = (100 * (p - hiAgo)) / p
    down[i] = (100 * (p - loAgo)) / p
  }
  const got = ind.aroon(high, low, n, p)
  same('aroon up', got.up, up)
  same('aroon down', got.down, down)
}

{
  const [f, m, s] = [7, 14, 28]
  const ratio = (i, len) => {
    let b = 0
    let t = 0
    for (let j = i - len + 1; j <= i; j++) {
      const floor = Math.min(low[j], close[j - 1])
      const ceil = Math.max(high[j], close[j - 1])
      b += close[j] - floor
      t += ceil - floor
    }
    return t > 0 ? b / t : NaN
  }
  const want = nan()
  for (let i = s; i < n; i++) {
    const v = 100 * ((4 * ratio(i, f) + 2 * ratio(i, m) + ratio(i, s)) / 7)
    if (isFinite(v)) want[i] = v
  }
  same('ultimate oscillator', ind.ultimate(high, low, close, n, f, m, s), want)
}

{
  const p = 9
  const want = nan()
  for (let i = p; i < n; i++) {
    const moves = []
    for (let j = i - p + 1; j <= i; j++) moves.push(close[j] - close[j - 1])
    const ups = moves.filter((d) => d > 0).reduce((a, b) => a + b, 0)
    const downs = -moves.filter((d) => d < 0).reduce((a, b) => a + b, 0)
    if (ups + downs > 0) want[i] = (100 * (ups - downs)) / (ups + downs)
  }
  same('cmo', ind.cmo(close, n, p), want)
}

// Paper fixtures for the four.
{
  // y = 1, 2, 4 on x = 0, 1, 2: mean 7/3, slope 3/2, so the line at x = 2
  // is 7/3 + 3/2 = 23/6.
  const got = ind.lsma(Float64Array.from([1, 2, 4]), 3, 3)
  check('lsma fixture', near(got[2], 23 / 6), `got ${got[2]}`)
  check('lsma is blank before its window', Number.isNaN(got[1]))
}

{
  // Highs 1 3 2 3 1 over a period of 4, which is a window of five. The high
  // of 3 is printed twice, 3 bars ago and 1 bar ago; TradingView takes the
  // older one, so Aroon Up reads 100 x (4 - 3) / 4 = 25, not the 75 TA-Lib's
  // newest-wins rule would give. The low of 1 is tied the same way, 4 bars
  // ago and on this bar, and reads 0.
  const h = Float64Array.from([1, 3, 2, 3, 1])
  const got = ind.aroon(h, h, 5, 4)
  check('aroon up breaks a tie to the oldest bar', got.up[4] === 25, `got ${got.up[4]}`)
  check('aroon down breaks a tie to the oldest bar', got.down[4] === 0, `got ${got.down[4]}`)
  check('aroon starts at index period', Number.isNaN(got.up[3]) && isFinite(got.up[4]))
}

{
  // A high exactly `period` bars back is still inside the window and reads 0.
  // A window of `period` bars would have dropped it and read 50 instead.
  const h = Float64Array.from([5, 1, 1])
  const got = ind.aroon(h, h, 3, 2)
  check('aroon window is period + 1 bars', got.up[2] === 0, `got ${got.up[2]}`)
}

{
  // Every bar 10 to 12, closing at 11. Buying pressure 1 on a range of 2, so
  // every window is a half and the oscillator is 50, from bar `slow` on.
  const h = new Float64Array(6).fill(12)
  const l = new Float64Array(6).fill(10)
  const c = new Float64Array(6).fill(11)
  const got = ind.ultimate(h, l, c, 6, 1, 2, 3)
  check('ultimate fixture', near(got[3], 50), `got ${got[3]}`)
  check('ultimate is blank until bar slow', Number.isNaN(got[2]))
  const flat = new Float64Array(6).fill(11)
  check('ultimate draws a gap over a window that never traded',
    ind.ultimate(flat, flat, flat, 6, 1, 2, 3).every((v) => Number.isNaN(v)))
}

{
  // Changes +1, -1, +2: up 3, down 1, so 100 x 2 / 4 = 50.
  const got = ind.cmo(Float64Array.from([10, 11, 10, 12]), 4, 3)
  check('cmo fixture', near(got[3], 50), `got ${got[3]}`)
  check('cmo is blank before its window', Number.isNaN(got[2]))
  const still = ind.cmo(new Float64Array(5).fill(3), 5, 3)
  check('cmo of a still market is a gap, not a zero', Number.isNaN(still[4]))
}

// Ichimoku, with every midpoint taken off a sliced window, and the two shifts
// checked by where a known value lands rather than by the loop that put it
// there.
{
  const mid = (i, p) => {
    if (i < p - 1) return NaN
    const hs = Array.from(high.slice(i - p + 1, i + 1))
    const ls = Array.from(low.slice(i - p + 1, i + 1))
    return (Math.max(...hs) + Math.min(...ls)) / 2
  }
  const got = ind.ichimoku(high, low, close, n, 9, 26, 52, 26)
  const tk = nan()
  const kj = nan()
  for (let i = 0; i < n; i++) {
    tk[i] = mid(i, 9)
    kj[i] = mid(i, 26)
  }
  same('ichimoku conversion', got.tenkan, tk)
  same('ichimoku base', got.kijun, kj)
  check('ichimoku shift is displacement - 1', got.shift === 25, `got ${got.shift}`)
  check('ichimoku spans run a shift past the series', got.spanA.length === n + 25)
  let spansOk = true
  for (let i = 0; i < n; i++) {
    const a = got.spanA[i + 25]
    const b = got.spanB[i + 25]
    const wantA = (mid(i, 9) + mid(i, 26)) / 2
    const wantB = mid(i, 52)
    if (!near(a, wantA) || !near(b, wantB)) spansOk = false
  }
  check('ichimoku leading spans are drawn 25 bars after the bar that made them', spansOk)
  let lagOk = true
  for (let i = 0; i < n; i++) {
    const want = i + 25 < n ? close[i + 25] : NaN
    if (!near(got.lag[i], want)) lagOk = false
  }
  check('ichimoku lagging span is the close from 25 bars later', lagOk)
}

// Pivots, against TradingView's support page rewritten in the other textbook
// form, R3 = H + 2(P - L), so the same formula cannot be wrong in both.
{
  const bar = { high: 110, low: 90, close: 104 }
  const p = (110 + 90 + 104) / 3
  const got = ind.pivots(bar)
  check('pivot', near(got.p, p))
  check('pivot r1', near(got.r1, 2 * p - 90))
  check('pivot s1', near(got.s1, 2 * p - 110))
  check('pivot r2', near(got.r2, p + 20))
  check('pivot s2', near(got.s2, p - 20))
  check('pivot r3', near(got.r3, 110 + 2 * (p - 90)))
  check('pivot s3', near(got.s3, 90 - 2 * (110 - p)))
  check('pivots refuse a bar with no close', ind.pivots({ high: 1, low: 1 }) === null)
  check('pivots refuse a low above the high', ind.pivots({ high: 1, low: 2, close: 1.5 }) === null)
}

// Agreement is not enough on its own: two implementations that both return NaN
// for every bar agree perfectly. Every series is required to actually say
// something over this window.
{
  const drawn = (a) => [...a].filter(isFinite).length
  const wants = [
    ['wma', ind.wma(close, n, 9), 100],
    ['rma', ind.rma(close, n, 14), 100],
    ['atr', ind.atr(high, low, close, n, 14), 100],
    ['hma', ind.hma(close, n, 16), 90],
    ['dema', ind.dema(close, n, 12), 80],
    ['tema', ind.tema(close, n, 12), 70],
    ['dmi', ind.dmi(high, low, close, n, 14).adx, 70],
    ['cci', ind.cci(high, low, close, n, 20), 90],
    ['stochRsi', ind.stochRsi(close, n, 14, 14, 3, 3).k, 70],
    ['awesome', ind.awesome(high, low, n), 80],
    ['trix', ind.trix(close, n, 18), 50],
    ['momentum', ind.momentum(close, n, 10), 100],
    ['stdev', ind.stdev(close, n, 20), 90],
    ['vortex', ind.vortex(high, low, close, n, 14).plus, 100],
    ['choppiness', ind.choppiness(high, low, close, n, 14), 100],
    ['accDist', ind.accDist(high, low, close, volume, n), 120],
    ['pvt', ind.pvt(close, volume, n), 120],
    ['easeOfMovement', ind.easeOfMovement(high, low, volume, n, 14), 100],
    ['volumeOsc', ind.volumeOsc(volume, n, 5, 10), 100],
    ['forceIndex', ind.forceIndex(close, volume, n, 13), 100],
    ['keltner', ind.keltner(high, low, close, n, 20, 2, 10).up, 90],
    ['superTrend', ind.superTrend(high, low, close, n, 10, 3).line, 100],
    ['lsma', ind.lsma(close, n, 25), 90],
    ['aroon', ind.aroon(high, low, n, 14).up, 100],
    ['ultimate', ind.ultimate(high, low, close, n, 7, 14, 28), 80],
    ['cmo', ind.cmo(close, n, 9), 100],
    ['ichimoku span b', ind.ichimoku(high, low, close, n).spanB, 60],
  ]
  for (const [name, series, least] of wants) {
    check(`${name} draws something`, drawn(series) >= least,
      `only ${drawn(series)} of ${n} bars`)
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)

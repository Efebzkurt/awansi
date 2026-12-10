/**
 * A range chart sent only its last bars still draws the day's VWAP.
 *
 * At $100 a bar on a day BTC fell eight thousand, the fifteen hundred bars a
 * snapshot carries began at 08:34 UTC, and the VWAP added up from there:
 * 48,155 against the 1m chart's 48,894.
 */
import { describe, expect, it } from 'vitest'
import { fromRangeBars } from '../src/features/market/series.ts'
import { sessionVwap, SESSION_MS } from '../src/features/chart/lib/vwap.js'

const DAY = 20 * SESSION_MS
// A day of bars falling from 53,000, and two from the day before.
const bars = []
for (let i = -2; i < 60; i++) {
  const p = 53000 - i * 100
  const v = 1 + (i % 7)
  bars.push({ t: DAY + i * 600_000, o: p, h: p + 50, l: p - 50, c: p - 40, v, q: v * (p + i % 3), seq: i + 3 })
}

// What the daemon sends beside the last `k`: the day's bars ahead of them.
function leadFor(k) {
  const lead = { day: DAY, q: 0, v: 0, sq: 0, n: 0 }
  for (const b of bars.slice(0, bars.length - k)) {
    if (b.t < DAY) continue
    lead.q += b.q
    lead.v += b.v
    lead.sq += b.q * b.q / b.v
    lead.n++
  }
  return lead
}

describe('a range VWAP from a lead', () => {
  const whole = fromRangeBars(bars, 'BTCUSDC')
  const full = sessionVwap(whole)
  const last = (r) => [r.vwap[r.n - 1], r.sigma[r.n - 1]]

  it('matches the whole day when only the last bars were sent', () => {
    const k = 20
    const sent = fromRangeBars(bars.slice(-k), 'BTCUSDC', leadFor(k))
    const got = sessionVwap(sent)
    const [v, s] = last(got)
    const [fv, fs] = last(full)
    expect(v).toBeCloseTo(fv, 6)
    expect(s).toBeCloseTo(fs, 6)
    // The first bar sent already carries the day behind it.
    expect(got.vwap[0]).toBeCloseTo(full.vwap[full.n - k], 6)
  })

  it('starts from the first bar without one, as before', () => {
    const k = 20
    const sent = fromRangeBars(bars.slice(-k), 'BTCUSDC')
    const [v] = last(sessionVwap(sent))
    expect(Math.abs(v - last(full)[0])).toBeGreaterThan(100)
  })

  it('ignores a lead for another day', () => {
    const k = 20
    const stale = { ...leadFor(k), day: DAY - SESSION_MS }
    const a = last(sessionVwap(fromRangeBars(bars.slice(-k), 'BTCUSDC', stale)))
    const b = last(sessionVwap(fromRangeBars(bars.slice(-k), 'BTCUSDC')))
    expect(a[0]).toBeCloseTo(b[0], 9)
  })
})

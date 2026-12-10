/**
 * Price grouping, which decides both what a row of the book means and how it
 * is written down. Getting the decimals wrong does not throw, it prints a
 * whole panel of prices as 0.00.
 */
import { describe, it, expect } from 'vitest'
import { GROUPS, aggregate, bandOf, groupsFor } from '../src/features/market/depth.js'

describe('groupsFor', () => {
  it('offers every multiple of the tick the venue quotes in', () => {
    const got = groupsFor(0.1)
    expect(got.map((g) => g.mult)).toEqual(GROUPS)
    expect(got.map((g) => g.step)).toEqual(GROUPS.map((m) => 0.1 * m))
  })

  it('writes a tenth-of-a-dollar tick with one decimal, and fewer as it coarsens', () => {
    expect(groupsFor(0.1).map((g) => g.dp)).toEqual([1, 0, 0, 0, 0])
  })

  // JavaScript writes anything below a millionth in exponential notation, and
  // reading the decimals off "1e-7" as text found none. 1MBABYDOGEUSDT ticks in
  // 1e-7 and trades around 0.0012, so the book and the ladder printed every
  // price as 0.00.
  it('counts the decimals of a tick written as an exponent', () => {
    expect(groupsFor(1e-7).map((g) => g.dp)).toEqual([7, 6, 5, 4, 3])
    expect(groupsFor(1e-8)[0].dp).toBe(8)
  })

  it('reads a mantissa as well as an exponent', () => {
    expect(groupsFor(2.5e-7)[0].dp).toBe(8)
  })

  it('needs no decimals for a tick of a whole unit or more', () => {
    expect(groupsFor(1).map((g) => g.dp)).toEqual([0, 0, 0, 0, 0])
    expect(groupsFor(5)[0].dp).toBe(0)
  })

  // A tick that small still has to put two neighbouring prices in two rows.
  it('keeps a finely quoted market out of a single band', () => {
    const step = groupsFor(1e-7)[0].step
    expect(bandOf(0.0012001, step, false)).not.toBe(bandOf(0.0012002, step, false))
  })
})

describe('aggregate', () => {
  it('adds levels into the band they fall in, best first', () => {
    const bids = [{ p: 0.0012003, s: 1 }, { p: 0.0012007, s: 2 }, { p: 0.0011, s: 5 }]
    const got = aggregate(bids, 1e-6, false)
    expect(got[0].s).toBe(3)
    expect(got[0].p).toBeGreaterThan(got[1].p)
  })
})

/**
 * Where a level's box is drawn when several levels are in the same place.
 *
 * The strip beyond the price axis names each level, VWAP, PDH, ST, the moving
 * averages, and each box has to sit on its own price. When two of them are a
 * few ticks apart the boxes overlap, so somebody has to move, and how far and
 * in which direction is the whole of what stackPills decides.
 *
 * The version this replaces pushed each colliding pill down onto the one above.
 * That is a cascade: the displacement of every collision lands on the last pill
 * of the run, which was drawn gridlines away from its own level. A label two
 * pixels off its price is a label; one two gridlines off is wrong.
 */
import { describe, it, expect } from 'vitest'
import { stackPills, PD_STACK, PD_ADRIFT } from '../src/features/chart/engine/layout.js'

const TOP = 9
const BOTTOM = 609

const at = (...prices) => prices.map((raw, i) => ({ key: `k${i}`, raw }))
const place = (pills, top = TOP, bottom = BOTTOM) => stackPills(pills, top, bottom)
// How far the box is from its level, and which way. Positive means the box was
// pushed down the screen, which puts the level above it, larger y is lower.
const drift = (p) => p.y - p.raw

describe('pills that do not collide', () => {
  it('sit exactly on their level', () => {
    const out = place(at(100, 200, 300))
    for (const p of out) {
      expect(p.y).toBe(p.raw)
      expect(p.off).toBe(null)
    }
  })

  it('come back in price order whatever order they went in', () => {
    const out = place(at(300, 100, 200))
    expect(out.map((p) => p.raw)).toEqual([100, 200, 300])
  })
})

describe('pills that collide', () => {
  it('never overlap', () => {
    const out = place(at(100, 104, 108, 112, 116))
    for (let i = 1; i < out.length; i++) {
      expect(out[i].y - out[i - 1].y).toBeGreaterThanOrEqual(PD_STACK - 1e-9)
    }
  })

  // The bug, as a number. Five pills inside twenty pixels: the cascade put the
  // last one 56px below its price and left the first one exact. Centred, the
  // worst is half that and the run straddles where it started.
  it('share the displacement instead of piling it on the last one', () => {
    const out = place(at(100, 105, 110, 115, 120))
    const worst = Math.max(...out.map((p) => Math.abs(drift(p))))
    expect(worst).toBeLessThan(30)

    const up = out.filter((p) => drift(p) < 0)
    const down = out.filter((p) => drift(p) > 0)
    expect(up.length).toBeGreaterThan(0)
    expect(down.length).toBeGreaterThan(0)
  })

  // What the cascade could not do: keep the run where the levels are. The mean
  // of where the boxes end up is the mean of where the levels were.
  it('leaves the run centred on the prices it is describing', () => {
    const raws = [100, 105, 110, 115, 120]
    const out = place(at(...raws))
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
    expect(mean(out.map((p) => p.y))).toBeCloseTo(mean(raws), 6)
  })

  // Centring one group can push it into the next, and the merged group's mean
  // moves again. Two separate clusters close together have to end up as one
  // evenly spaced run rather than two overlapping ones.
  it('merges groups that centring pushes together', () => {
    const out = place(at(100, 103, 106, 130, 133, 136))
    for (let i = 1; i < out.length; i++) {
      expect(out[i].y - out[i - 1].y).toBeGreaterThanOrEqual(PD_STACK - 1e-9)
    }
  })

  it('keeps a distant level out of its neighbours\' arithmetic', () => {
    const out = place(at(100, 105, 110, 400))
    const far = out.find((p) => p.raw === 400)
    expect(far.y).toBe(400)
    expect(far.off).toBe(null)
  })
})

describe('the caret', () => {
  it('is absent while a pill is on its price', () => {
    expect(place(at(100, 200))[0].off).toBe(null)
  })

  it('points the way the level lies when a pill has been moved', () => {
    const out = place(at(100, 105, 110, 115, 120))
    for (const p of out) {
      if (drift(p) > PD_ADRIFT) expect(p.off).toBe('up')
      else if (drift(p) < -PD_ADRIFT) expect(p.off).toBe('down')
      else expect(p.off).toBe(null)
    }
    // And at least one of a five-deep stack has moved far enough to say so.
    expect(out.some((p) => p.off !== null)).toBe(true)
  })

  // A pill nudged by a pixel is still on its level as far as a reader is
  // concerned, and a caret on every pill in a busy strip would mean nothing.
  it('says nothing about a nudge too small to see', () => {
    const out = place(at(300, 300 + PD_STACK - 1))
    for (const p of out) expect(Math.abs(drift(p))).toBeLessThanOrEqual(PD_ADRIFT)
    for (const p of out) expect(p.off).toBe(null)
  })

  // A level off the top of the chart is clamped to the edge, and the caret is
  // what says the price is further up. This is what it originally meant and it
  // still has to mean it.
  it('still marks a level that is off the chart', () => {
    const out = place(at(-500, 300))
    const off = out.find((p) => p.raw === -500)
    expect(off.y).toBe(TOP)
    expect(off.off).toBe('up')

    const below = place(at(300, 2000)).find((p) => p.raw === 2000)
    expect(below.y).toBe(BOTTOM)
    expect(below.off).toBe('down')
  })
})

describe('the edges', () => {
  it('draws nothing above the top of the plot', () => {
    const out = place(at(10, 12, 14, 16, 18))
    for (const p of out) expect(p.y).toBeGreaterThanOrEqual(TOP)
  })

  it('does not hang a group off the bottom', () => {
    const out = place(at(600, 602, 604, 606, 608))
    for (const p of out) expect(p.y).toBeLessThanOrEqual(BOTTOM)
    for (let i = 1; i < out.length; i++) {
      expect(out[i].y - out[i - 1].y).toBeGreaterThanOrEqual(PD_STACK - 1e-9)
    }
  })

  // More levels than the strip has room for. It cannot place them all, and what
  // it must not do is run off the top: the first pill is the one a reader
  // matches against the top of the chart.
  it('overflows downwards when there is no room at all', () => {
    const many = at(...Array.from({ length: 60 }, (_, i) => 300 + i * 0.5))
    const out = place(many, TOP, TOP + 100)
    expect(out[0].y).toBeGreaterThanOrEqual(TOP)
  })

  it('has nothing to do with no pills', () => {
    expect(place(at())).toEqual([])
  })
})

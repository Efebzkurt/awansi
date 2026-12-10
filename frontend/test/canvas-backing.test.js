import { describe, expect, it } from 'vitest'
import { backingSize } from '../src/features/chart/engine/backing.js'

/**
 * The chart canvas is shown at its backing store's own size, so the browser
 * never stretches it. A chart 527px wide at 125% is 658.75 device pixels;
 * stored at 658 and shown at 527px, it was stretched by three quarters of a
 * pixel, and its one pixel candles smeared over two pixels part of the way
 * across, which read as the middle of the chart going darker.
 */
describe('the chart canvas size', () => {
  it('shows the store at one canvas pixel per screen pixel', () => {
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
      for (const w of [300, 527, 527.4, 641, 999.9]) {
        const s = backingSize(w, 252, dpr)
        expect(s.cssW * dpr).toBeCloseTo(s.pw, 9)
        expect(s.cssH * dpr).toBeCloseTo(s.ph, 9)
        // Never wider than the box it is in.
        expect(s.cssW).toBeLessThanOrEqual(w)
      }
    }
  })

  it('is the case that stretched: 527px at 125%', () => {
    expect(backingSize(527, 252, 1.25)).toEqual({ pw: 658, ph: 315, cssW: 526.4, cssH: 252 })
  })
})

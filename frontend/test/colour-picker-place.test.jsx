import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Swatch from '../src/features/chart/Swatch.jsx'
import { besideBox } from '../src/shared/lib/place.js'
import { resetCustomForTests } from '../src/features/chart/lib/colour.js'

/**
 * The colour picker the grid's plus opens stays on the screen.
 *
 * It was always placed to the right of the grid, which is itself to the right
 * of whatever panel it opened from. From an indicator's gear, near the right of
 * the window, that put the picker past the edge, and pressing the plus looked
 * like it did nothing at all.
 */

describe('besideBox', () => {
  it('opens to the right when there is room', () => {
    expect(besideBox(100, 300, 200, 1000)).toBe(308)
  })

  it('opens to the left when the right would run off the window', () => {
    expect(besideBox(500, 700, 200, 800)).toBe(292)
  })

  it('is pinned inside the window when neither side has room', () => {
    expect(besideBox(50, 350, 300, 400)).toBe(92)
  })
})

describe('the picker behind the plus', () => {
  const W = 800
  const H = 700
  const saved = {}
  // jsdom lays nothing out, so each part reports the box it would have on a
  // window 800 wide with the swatch row near its right-hand side.
  const RECTS = {
    'cp-row': { left: 460, top: 300, width: 120, height: 24 },
    'cp-grid': { left: 590, top: 200, width: 200, height: 330 },
    'cp-picker': { left: 0, top: 0, width: 214, height: 240 },
  }

  beforeEach(() => {
    resetCustomForTests()
    saved.rect = Element.prototype.getBoundingClientRect
    saved.w = window.innerWidth
    saved.h = window.innerHeight
    Element.prototype.getBoundingClientRect = function rect() {
      const k = Object.keys(RECTS).find((c) => this.classList?.contains(c))
      const r = k ? RECTS[k] : { left: 0, top: 0, width: 0, height: 0 }
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON() {} }
    }
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: W })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: H })
  })

  afterEach(() => {
    cleanup()
    Element.prototype.getBoundingClientRect = saved.rect
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: saved.w })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: saved.h })
  })

  it('opens inside the window', () => {
    render(<Swatch label="Line" value="#eaecef" onChange={() => {}} tip={() => ({})} />)
    fireEvent.click(screen.getByText('Line'))
    fireEvent.click(screen.getByRole('button', { name: 'add a colour' }))
    const picker = screen.getByRole('dialog', { name: 'add a colour' })
    const left = parseFloat(picker.style.left)
    expect(Number.isFinite(left)).toBe(true)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(left + RECTS['cp-picker'].width).toBeLessThanOrEqual(W)
  })
})

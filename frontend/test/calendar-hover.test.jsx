import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

// Every square's label goes through signedUsd, so how often it runs is how
// many squares were drawn.
vi.mock('../src/features/profile/amounts.jsx', async (orig) => {
  const m = await orig()
  return {
    ...m,
    signedUsd: (v) => {
      globalThis.__drawn = (globalThis.__drawn || 0) + 1
      return m.signedUsd(v)
    },
  }
})

import PnlCalendar from '../src/features/profile/PnlCalendar.jsx'
import { Tip, useTips } from '../src/shared/ui/Tip.jsx'
import { portfolio } from '../src/shared/api/demo.js'

/**
 * Pointing along the year view.
 *
 * Each square has a tip, and the tips were the page's, held at the top of the
 * app: every square the pointer crossed opened one and closed one there, and
 * each of those redrew the whole page, five hundred squares, the chart and the
 * trade history with it. Measured in the browser at around two hundred
 * milliseconds a time, which is the stutter. Moving from one square to the
 * next should draw next to nothing.
 */

// The page as the app has it: tips held above the calendar and passed down.
function Page({ port }) {
  const [tip, tipFor] = useTips()
  return (
    <>
      <PnlCalendar port={port} tipFor={tipFor} />
      <Tip tip={tip} />
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the year view under the pointer', () => {
  it('opens each square\'s tip without drawing the year again', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const now = Date.now()
    render(<Page port={portfolio(now)} />)
    const cal = within(screen.getByRole('heading', { name: 'Calendar' }).closest('section'))
    act(() => { fireEvent.click(cal.getByRole('button', { name: 'Year' })) })

    // Two squares of this month that are on record.
    const days = [...document.querySelectorAll('.cal-grid.small .cal-day.up, .cal-grid.small .cal-day.down')]
    expect(days.length).toBeGreaterThan(2)
    const [a, b] = days.slice(-2)

    // The first tip waits a moment, the way every tip here does.
    act(() => { fireEvent.mouseEnter(a) })
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.getByText(a.getAttribute('aria-label'))).toBeTruthy()

    // On to the next square: the tip closes, and the next one opens after the
    // same moment.
    globalThis.__drawn = 0
    act(() => {
      fireEvent.mouseLeave(a)
      fireEvent.mouseEnter(b)
    })
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.getByText(b.getAttribute('aria-label'))).toBeTruthy()
    // The two squares at most, never the year: it has over three hundred.
    expect(globalThis.__drawn).toBeLessThan(10)
  })
})

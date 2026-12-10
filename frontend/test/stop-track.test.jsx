import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import StopTrack from '../src/shared/ui/StopTrack.jsx'

// A slider with its stops on the line and their values under it, the leverage
// dialog's track and the ticket's size line. A press on a stop's mark or its
// value puts the dot there.

afterEach(cleanup)

function draw(t, over = {}) {
  const picks = { a: vi.fn(), b: vi.fn(), c: vi.fn() }
  render(
    <StopTrack
      min={0} max={100} step={1} value={t * 100} t={t} onChange={vi.fn()} label="size"
      stops={[
        { key: 'a', t: 0, label: '0%', on: t === 0, onPick: picks.a },
        { key: 'b', t: 0.5, label: '50%', on: t === 0.5, onPick: picks.b },
        { key: 'c', t: 1, label: '100%', on: t === 1, onPick: picks.c },
      ]}
      {...over}
    />,
  )
  return picks
}

const dots = () => [...document.querySelectorAll('.stop-dot')]

describe('a track with stops', () => {
  it('picks a stop from its value under the line, and from its mark on it', () => {
    const picks = draw(0)
    fireEvent.click(screen.getByRole('button', { name: '50%' }))
    expect(picks.b).toHaveBeenCalledTimes(1)
    fireEvent.click(dots()[2])
    expect(picks.c).toHaveBeenCalledTimes(1)
  })

  it('lights the value the dot is on, hides the mark under it, and fills behind it', () => {
    draw(0.5)
    expect(screen.getByRole('button', { name: '50%' }).classList.contains('on')).toBe(true)
    expect(dots().map((d) => d.className)).toEqual(['stop-dot past', 'stop-dot past under', 'stop-dot'])
  })

  it('can leave the marks off the line and keep the values', () => {
    draw(0, { marks: false })
    expect(dots()).toEqual([])
    expect(screen.getByRole('button', { name: '50%' })).toBeTruthy()
  })

  it('sends the slider value as a number', () => {
    const onChange = vi.fn()
    draw(0, { onChange })
    fireEvent.change(screen.getByRole('slider', { name: 'size' }), { target: { value: '42' } })
    expect(onChange).toHaveBeenCalledWith(42)
  })
})

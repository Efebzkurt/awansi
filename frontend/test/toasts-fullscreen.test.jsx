/**
 * A message that arrives while a widget fills the screen is shown there.
 *
 * The browser draws the full screen element and nothing else, and the toasts
 * were on the body, so they were drawn on a page nobody could see.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import Toasts from '../src/features/account/Toasts.jsx'
import { TOAST_MS } from '../src/features/account/useToasts.js'

const full = (el) => {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el })
  act(() => { document.dispatchEvent(new Event('fullscreenchange')) })
}

afterEach(() => {
  cleanup()
  delete document.fullscreenElement
})

describe('the toasts', () => {
  const one = [{ id: 1, kind: 'ok', title: 'Order Accepted' }]

  it('move into the widget that goes full screen, and back out when it leaves', () => {
    const widget = document.createElement('section')
    document.body.appendChild(widget)
    render(<Toasts toasts={one} onDismiss={() => {}} />)
    expect(widget.querySelector('.toasts')).toBe(null)

    full(widget)
    expect(widget.querySelector('.toasts')?.textContent).toContain('Order Accepted')

    full(null)
    expect(widget.querySelector('.toasts')).toBe(null)
    expect(document.body.querySelector('.toasts')).not.toBe(null)
    widget.remove()
  })

  it('are drawn in the full screen widget when they arrive while it is up', () => {
    const widget = document.createElement('section')
    document.body.appendChild(widget)
    full(widget)
    render(<Toasts toasts={one} onDismiss={() => {}} />)
    expect(widget.querySelector('.toasts')).not.toBe(null)
    widget.remove()
  })
})

describe('the line along a toast\'s foot', () => {
  it('runs for the toast\'s time, from when it was put up', () => {
    const at = Date.now() - 2000
    render(<Toasts toasts={[{ id: 1, kind: 'ok', title: 'Filled', at }]} onDismiss={() => {}} />)
    const line = document.querySelector('.toast .toast-life')
    expect(line).not.toBe(null)
    expect(line.style.animationDuration).toBe(`${TOAST_MS}ms`)
    // Two seconds gone, so it starts two seconds in.
    expect(parseInt(line.style.animationDelay, 10)).toBeLessThanOrEqual(-2000)
    expect(parseInt(line.style.animationDelay, 10)).toBeGreaterThan(-2500)
  })

  it('is on the ones with a button too', () => {
    render(
      <Toasts
        toasts={[{ id: 1, kind: 'note', title: 'Sign in', at: Date.now(), action: { label: 'Go', onClick: () => {} } }]}
        onDismiss={() => {}}
      />,
    )
    expect(document.querySelector('.toast-doing .toast-life')).not.toBe(null)
  })
})

describe('the line, drawn again', () => {
  // Recomputed per render, the delay moved the running animation on by the
  // time already gone, and the line ran out before the toast went.
  it('keeps the head start it appeared with', () => {
    const at = Date.now()
    const t = [{ id: 1, kind: 'ok', title: 'Filled', at }]
    const { rerender } = render(<Toasts toasts={t} onDismiss={() => {}} />)
    const first = document.querySelector('.toast-life').style.animationDelay
    const later = vi.spyOn(Date, 'now').mockReturnValue(at + 3000)
    rerender(<Toasts toasts={[...t]} onDismiss={() => {}} />)
    expect(document.querySelector('.toast-life').style.animationDelay).toBe(first)
    later.mockRestore()
  })

  it('starts again when the toast is replaced in place', () => {
    const at = Date.now()
    const { rerender } = render(<Toasts toasts={[{ id: 1, kind: 'ok', title: 'Working', at: at - 4000 }]} onDismiss={() => {}} />)
    expect(parseInt(document.querySelector('.toast-life').style.animationDelay, 10)).toBeLessThanOrEqual(-4000)
    rerender(<Toasts toasts={[{ id: 1, kind: 'ok', title: 'Filled', at }]} onDismiss={() => {}} />)
    expect(parseInt(document.querySelector('.toast-life').style.animationDelay, 10)).toBeGreaterThan(-200)
  })
})

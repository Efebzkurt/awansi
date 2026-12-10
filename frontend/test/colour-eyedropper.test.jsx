import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import ColourPicker from '../src/features/chart/ColourPicker.jsx'

/**
 * The eyedropper in the picker behind the grid's plus: a colour read off
 * whatever pixel is clicked next, anywhere on the screen.
 *
 * jsdom has no EyeDropper, so each test hands the window one, or leaves it
 * without, which is Firefox and Safari today.
 */

afterEach(() => {
  cleanup()
  delete window.EyeDropper
})

function mount() {
  const onOk = vi.fn()
  render(<ColourPicker start="#eaecef" at={{ left: 0, top: 0 }} onOk={onOk} onCancel={() => {}} />)
  return { onOk }
}

describe('the eyedropper', () => {
  it('takes the colour of the pixel that was clicked', async () => {
    window.EyeDropper = class { open() { return Promise.resolve({ sRGBHex: '#12a4b6' }) } }
    const { onOk } = mount()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'pick a colour from the screen' }))
    })
    expect(screen.getByRole('textbox', { name: 'hex' }).value).toBe('#12A4B6')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(onOk).toHaveBeenCalledWith('#12a4b6')
  })

  it('leaves the colour as it was when it is backed out of', async () => {
    window.EyeDropper = class { open() { return Promise.reject(new DOMException('aborted', 'AbortError')) } }
    mount()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'pick a colour from the screen' }))
    })
    expect(screen.getByRole('textbox', { name: 'hex' }).value).toBe('#EAECEF')
  })

  it('is not offered where the browser cannot do it', () => {
    mount()
    expect(screen.queryByRole('button', { name: 'pick a colour from the screen' })).toBeNull()
  })
})

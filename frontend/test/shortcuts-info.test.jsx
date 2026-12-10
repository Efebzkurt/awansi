/**
 * The "i" in the header opens the keyboard shortcuts.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import Shortcuts from '../src/app/Shortcuts.jsx'

afterEach(cleanup)

describe('the info button', () => {
  it('opens the keyboard shortcuts', () => {
    render(<Shortcuts />)
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }))
    expect(screen.getByText('Keyboard')).toBeTruthy()
  })
})

import { describe, expect, it } from 'vitest'
import { nameIsCut } from '../src/features/chart/ChartPane.jsx'

// A narrow pane shows ZECUS... or the short name, and the whole contract opens
// out over the header on hover. Only when it is cut: an uncut name opening
// would cover the button with the same word.

function title({ long = 'ZECUSDT', short = 'ZEC', shortShown = false, scroll = 50, client = 50 }) {
  const root = document.createElement('div')
  root.innerHTML = `<button class="title-btn"><span class="sym">${long}</span><span class="sym sym-base">${short}</span></button>`
  const [full, base] = root.querySelectorAll('.sym')
  full.style.display = shortShown ? 'none' : 'inline'
  base.style.display = shortShown ? 'inline' : 'none'
  const shown = shortShown ? base : full
  Object.defineProperty(shown, 'scrollWidth', { value: scroll })
  Object.defineProperty(shown, 'clientWidth', { value: client })
  document.body.appendChild(root)
  return root
}

describe('whether the pane name is cut', () => {
  it('is not when the whole contract fits', () => {
    expect(nameIsCut(title({}), 'ZECUSDT')).toBe(false)
  })

  it('is when the whole contract runs into its ellipsis', () => {
    expect(nameIsCut(title({ scroll: 62, client: 40 }), 'ZECUSDT')).toBe(true)
  })

  it('is when the short name is standing in for it', () => {
    expect(nameIsCut(title({ shortShown: true }), 'ZECUSDT')).toBe(true)
  })

  it('is not with nothing to measure', () => {
    expect(nameIsCut(null, 'ZECUSDT')).toBe(false)
  })
})

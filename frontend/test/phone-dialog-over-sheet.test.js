/**
 * A dialog opened from a sheet is drawn over it on a phone.
 *
 * The phone turns every floating panel into a sheet at the foot of the screen,
 * at z-index 80, and a dialog's scrim sat at 60 from glass.css. So the chart
 * theme's Browse themes opened its dialog under the sheet it came from, and the
 * themes could not be seen.
 *
 * jsdom does no layout or stacking, so what is held here is the rule: the
 * phone's scrim is above every sheet phone/sheets.css draws, and the toasts
 * stay above the scrim.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles/phone/sheets.css', 'utf8')

// The z-index in each rule whose selectors include one ending in `name`.
function zFor(name) {
  const out = []
  const re = /([^{}]+)\{([^}]*)\}/g
  let m
  while ((m = re.exec(css))) {
    const sels = m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(',').map((s) => s.trim())
    const z = m[2].replace(/\/\*[\s\S]*?\*\//g, '').match(/z-index\s*:\s*(\d+)/)
    if (z && sels.some((s) => s.endsWith(name))) out.push(Number(z[1]))
  }
  return out
}

describe('the phone dialog layer', () => {
  it('puts the scrim over the floating panels made into sheets', () => {
    const [scrim] = zFor('.scrim')
    const [sheet] = zFor('.float-panel')
    expect(scrim, '.scrim z-index in phone/sheets.css').toBeTypeOf('number')
    expect(sheet, '.float-panel z-index in phone/sheets.css').toBeTypeOf('number')
    expect(scrim).toBeGreaterThan(sheet)
  })

  it('keeps the toasts level with the scrim, so they come out on top', () => {
    const [scrim] = zFor('.scrim')
    const [toasts] = zFor('.toasts')
    expect(toasts).toBeGreaterThanOrEqual(scrim)
  })
})

import { describe, expect, it } from 'vitest'
import { clean, fullPalette, MARK_DEFAULTS } from '../src/features/chart/lib/theme.js'

// A chart's colours saved before the position went purple and liquidation got
// its own dark red: every mark stored whole, alongside the candles that were the
// actual change. The shape found on a real account.
const savedBeforeTheChange = {
  bg: '#0e1117', up: '#66bb6a', down: '#f7525f', upBorder: '#388e3c', downBorder: '#b22833',
  bid: '#66bb6a', ask: '#f7525f', entry: '#ffffff', cross: '#787b86', draw: '#d1d4dc',
  drawSel: '#ffffff', inkDark: '#000000', inkLight: '#ffffff',
  alarm: '#f7525f', entryFilled: '#4d9fff',
}

describe('colours saved at an old default', () => {
  it('follow the current Position and Liquidation colours', () => {
    const p = fullPalette(savedBeforeTheChange)
    expect(p.entryFilled.toLowerCase()).toBe(MARK_DEFAULTS.entryFilled)
    expect(p.liq.toLowerCase()).toBe(MARK_DEFAULTS.liq)
  })

  it('keep everything that was actually chosen', () => {
    expect(clean(savedBeforeTheChange).up).toBe('#66bb6a')
    expect(clean({ entryFilled: '#ff9800' }).entryFilled).toBe('#ff9800')
    // A liquidation colour chosen under the old name still carries over.
    expect(clean({ alarm: '#ff00ff' }).liq).toBe('#ff00ff')
    // And one set under the new name wins over the old one.
    expect(clean({ alarm: '#ff00ff', liq: '#00ffff' }).liq).toBe('#00ffff')
  })
})

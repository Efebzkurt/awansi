/**
 * Profit and loss are green and red under every chart theme.
 *
 * The realized PnL pills and the open positions' PnL were coloured from --up
 * and --down, which are the candles and follow the chart theme. Under Mono the
 * candles are #e9e9e9 and #6f6f6f, so a gain and a loss came out as a light
 * grey and a dark grey. They take --bid and --ask now, the green and red the
 * palette cannot move.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

function body(file, selector) {
  const css = readFileSync(file, 'utf8')
  const re = /([^{}]+)\{([^}]*)\}/g
  let m
  while ((m = re.exec(css))) {
    const sels = m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(',').map((s) => s.trim())
    if (sels.includes(selector)) return m[2]
  }
  return null
}

const places = [
  ['the realized PnL pill', 'src/styles/terminal/history.css', '.ord-px .hist-pnl'],
  ['an open position\'s PnL', 'src/styles/terminal/positions.css', '.pos-pnl'],
]

// The rest of the gains and losses, and the phone's Long and Short buttons,
// which are buy and sell: each selector with the colour it should take.
const more = [
  ['src/styles/terminal/history.css', '.hist-trd .up', '--bid'],
  ['src/styles/terminal/history.css', '.hist-trd .down', '--ask'],
  ['src/styles/terminal/history.css', '.hist-pos-more .up', '--bid'],
  ['src/styles/terminal/history.css', '.hist-pos-more .down', '--ask'],
  ['src/styles/terminal/pane-bar.css', '.pnl.up b', '--bid'],
  ['src/styles/terminal/pane-bar.css', '.pnl.down b', '--ask'],
  ['src/styles/account/leverage.css', '.tpsl-say b.up', '--bid'],
  ['src/styles/account/leverage.css', '.tpsl-say b.down', '--ask'],
  ['src/styles/phone/shell.css', ':root[data-device="phone"] .ph-tb-btn.long', '--bid'],
  ['src/styles/phone/shell.css', ':root[data-device="phone"] .ph-tb-btn.short', '--ask'],
]

describe('the other gains, losses and sides', () => {
  for (const [file, selector, colour] of more) {
    it(`colours ${selector} from ${colour}`, () => {
      const rule = body(file, selector)
      expect(rule, `${selector} in ${file}`).not.toBeNull()
      expect(rule).toContain(`var(${colour})`)
      expect(rule).not.toMatch(/var\(--(up|down)\)/)
    })
  }

  it('leaves no candle colour on the profile page', () => {
    const css = readFileSync('src/styles/terminal/profile.css', 'utf8')
    expect(css).not.toMatch(/var\(--(up|down)\)/)
  })
})

for (const [name, file, base] of places) {
  describe(name, () => {
    for (const [side, colour] of [['up', '--bid'], ['down', '--ask']]) {
      it(`colours the ${side} figure from ${colour}, not the candles`, () => {
        const rule = body(file, `${base}.${side}`)
        expect(rule, `${base}.${side} in ${file}`).not.toBeNull()
        expect(rule).toContain(`var(${colour})`)
        expect(rule).not.toMatch(/var\(--(up|down)\)/)
      })
    }
  })
}

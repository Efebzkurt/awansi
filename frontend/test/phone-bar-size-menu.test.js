/**
 * The bar size menu opens on a phone.
 *
 * The phone's chart strip gave its row of controls `overflow-x: auto`, from
 * when that row was eight timeframe buttons that could run past the screen.
 * The row is now one picker and two toggles, and a box that scrolls on one
 * axis clips on both: the picker's menu opened 300px tall inside a row 30px
 * high and could not be seen, so the press seemed to do nothing.
 *
 * jsdom does no layout, so what is held here is the rule: nothing on the
 * phone gives that row an overflow that clips what hangs out of it.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles/phone/chart.css', 'utf8')

// Every rule whose selector names the row itself, not something inside it.
function rulesFor(name) {
  const out = []
  const re = /([^{}]+)\{([^}]*)\}/g
  let m
  while ((m = re.exec(css))) {
    const sels = m[1].split(',').map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    if (sels.some((s) => s.endsWith(name))) out.push(m[2])
  }
  return out
}

describe('the phone chart strip', () => {
  it('does not clip the bar size menu hung off its row', () => {
    const rules = rulesFor('.pane-tfs')
    expect(rules.length, '.pane-tfs rules in phone/chart.css').toBeGreaterThan(0)
    for (const body of rules) {
      expect(body).not.toMatch(/overflow(-x|-y)?\s*:\s*(auto|scroll|hidden|clip)/)
    }
  })
})

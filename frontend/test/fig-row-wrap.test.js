/**
 * A figure row in the ticket never runs out of its panel.
 *
 * The ticket's rail is 180px by default and can be dragged narrower. On the
 * demo account "Available 12,480.55 USDC" wanted 148px of a 126px row: the
 * label and the value were each held to one line by .ticket's nowrap, the row
 * could not wrap, and the value ran past the ticket's edge.
 *
 * jsdom does no layout, so what is held here is the rule that prevents it:
 * the row wraps when its two halves do not fit, and the value then sits on a
 * line of its own, still on the right.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles/terminal/ticket.css', 'utf8')

function rule(selector) {
  const at = css.indexOf(`${selector} {`)
  expect(at, `${selector} is in ticket.css`).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('.fig-row on a narrow ticket', () => {
  it('wraps rather than overflowing', () => {
    expect(rule('.fig-row')).toMatch(/flex-wrap:\s*wrap/)
  })

  it('keeps the value on the right when it drops to its own line', () => {
    const value = rule('.fig-row > :last-child')
    expect(value).toMatch(/margin-left:\s*auto/)
  })
})

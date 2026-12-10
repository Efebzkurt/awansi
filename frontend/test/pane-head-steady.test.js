/**
 * The chart's name does not move when the order ticket opens.
 *
 * Opening the ticket narrows the chart, and a narrow pane hides the readout
 * of the day's change and funding beside the price. That readout's 2px of
 * padding made it the tallest thing in the head, so the head shrank by 2.5px
 * when it went and the vertically centred name moved up a pixel.
 *
 * jsdom does no layout, so what is held here is the rule that prevents it:
 * the padding is taken back with an equal negative margin, and the readout
 * adds nothing to the head's height.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles/terminal/funding.css', 'utf8')

function rule(selector) {
  const at = css.indexOf(`${selector} {`)
  expect(at, `${selector} is in funding.css`).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('\n}', at))
}

describe('.pane-facts in the chart head', () => {
  it('takes back its vertical padding, so the head keeps its height without it', () => {
    const facts = rule('.pane-facts')
    const pad = facts.match(/padding:\s*(\d+)px\s/)
    const back = facts.match(/margin-block:\s*-(\d+)px/)
    expect(pad, 'vertical padding').toBeTruthy()
    expect(back, 'negative margin-block').toBeTruthy()
    expect(back[1]).toBe(pad[1])
  })
})

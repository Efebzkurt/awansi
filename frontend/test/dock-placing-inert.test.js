/**
 * With a widget on the pointer, nothing under it reacts.
 *
 * Carrying a widget, or a new one picked from the menu, the pointer is placing
 * it: a watchlist row lighting up under it, or a chart drawing its crosshair,
 * says the pointer could press them, and it cannot. The placing is heard at
 * the window (useDockPlacement), so the page under it can stop hearing the
 * pointer altogether while it lasts.
 *
 * jsdom does no hit testing, so what is held here is the rule that does it.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles/terminal/dock.css', 'utf8')

describe('body.dock-placing', () => {
  it('takes the pointer off everything on the page while a widget is placed', () => {
    const at = css.indexOf('body.dock-placing *')
    expect(at, 'body.dock-placing * is in dock.css').toBeGreaterThanOrEqual(0)
    const rule = css.slice(at, css.indexOf('}', at))
    expect(rule).toMatch(/pointer-events:\s*none\s*!important/)
  })
})

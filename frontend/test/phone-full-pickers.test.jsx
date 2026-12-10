/**
 * Two things a phone got wrong in its sheets.
 *
 * The watchlist's list of every market to add opened as a sheet over the
 * bottom of the screen, a short window onto several hundred rows; on a phone
 * it is the whole screen, as the chart's market list is.
 *
 * The leverage dialog's figure is set at 60px, the size of the decision, and
 * the phone's floor of 16px in every field (so iOS does not zoom) took it
 * down to 16. The floor must leave it alone. jsdom does no layout, so what is
 * held for that one is the rule.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'

vi.mock('../src/features/market/SymbolPicker.jsx', () => ({
  default: (p) => <div data-testid="picker" data-full={String(!!p.full)} data-title={p.title || ''} />,
}))
const { default: Watchlist } = await import('../src/features/watchlist/Watchlist.jsx')
const { PhoneContext } = await import('../src/shared/lib/phone.js')

afterEach(cleanup)

const rows = [{ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: '' }]
function adding(phone) {
  render(
    <PhoneContext.Provider value={phone}>
      <Watchlist rows={rows} tickers={{}} instruments={{}} current="BTCUSDT"
        venue="hyperliquid" onPick={() => {}} onChange={() => {}} onClose={() => {}} />
    </PhoneContext.Provider>,
  )
  fireEvent.click(screen.getByLabelText('edit the list'))
  fireEvent.click(screen.getByLabelText('add a symbol'))
  return screen.getByTestId('picker')
}

describe('the watchlist add list', () => {
  it('is the whole screen on a phone, under its own title', () => {
    const p = adding(true)
    expect(p.dataset.full).toBe('true')
    expect(p.dataset.title).toBe('Add to Watchlist')
  })
  it('hangs in the widget on the desk, as before', () => {
    expect(adding(false).dataset.full).toBe('false')
  })
})

describe("the phone's floor for fields", () => {
  it("leaves the leverage dialog's figure at its own size", () => {
    const css = readFileSync('src/styles/phone/shell.css', 'utf8')
    const at = css.indexOf('font-size: 16px;')
    const head = css.slice(css.lastIndexOf('*/', at), at)
    const inputs = head.split(',').map((s) => s.trim()).filter((s) => /\binput\b/.test(s))
    expect(inputs.length).toBeGreaterThan(0)
    for (const sel of inputs) expect(sel).toMatch(/input:not\(\.lev-big\)/)
  })
})

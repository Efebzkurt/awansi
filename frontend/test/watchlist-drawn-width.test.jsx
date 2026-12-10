import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import Watchlist from '../src/features/watchlist/Watchlist.jsx'

// A row short of room draws the watchlist under the width it is kept at. Kept
// at 412 and drawn at 272, it laid out its wide columns (the logo and three
// 58 to 70 pixel figures) in the narrow box, and the figures ran into the
// names. It reads the width it is drawn at now.

const rows = [{ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: '' }]

function drawnAt(px) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const w = this.classList.contains('wf') ? px : 0
    return { width: w, height: 0, left: 0, top: 0, right: w, bottom: 0, x: 0, y: 0 }
  })
}

const panel = () => render(
  <Watchlist rows={rows} tickers={{}} instruments={{}} current="BTCUSDT" width={412}
    venue="binance" onPick={() => {}} onChange={() => {}} onClose={() => {}} />,
).container

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the watchlist squeezed by the row', () => {
  it('takes its narrow rows from the width drawn, not the width kept', () => {
    drawnAt(272)
    expect(panel().querySelector('.watch').classList.contains('narrow')).toBe(true)
  })

  it('keeps its wide rows when it is drawn as wide as it is kept', () => {
    drawnAt(412)
    expect(panel().querySelector('.watch').classList.contains('narrow')).toBe(false)
  })
})

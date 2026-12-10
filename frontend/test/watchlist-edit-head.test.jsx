import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import Watchlist from '../src/features/watchlist/Watchlist.jsx'

// While editing, the head offers only add and the tick. A cross beside the
// tick read as "discard these changes", when it only hid the panel and every
// change was already saved.

const rows = [{ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: '' }]

function panel() {
  return render(
    <Watchlist rows={rows} tickers={{}} instruments={{}} current="BTCUSDT"
      venue="binance" onPick={() => {}} onChange={() => {}} onClose={() => {}} />,
  )
}

afterEach(cleanup)

describe('the watchlist head', () => {
  it('offers the cross only out of edit mode', () => {
    panel()
    expect(screen.getByLabelText('hide the watchlist')).toBeTruthy()
    expect(screen.queryByLabelText('add a symbol')).toBeNull()

    fireEvent.click(screen.getByLabelText('edit the list'))
    expect(screen.queryByLabelText('hide the watchlist')).toBeNull()
    expect(screen.getByLabelText('add a symbol')).toBeTruthy()
    expect(screen.getByLabelText('done editing')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('done editing'))
    expect(screen.getByLabelText('hide the watchlist')).toBeTruthy()
  })
})

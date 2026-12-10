import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../src/shared/api/history.js', async (orig) => ({
  ...(await orig()),
  fetchHistory: vi.fn(),
}))

import Blotter from '../src/features/account/Blotter.jsx'
import { fetchHistory, historyPath } from '../src/shared/api/history.js'
import { exact, isZero, isNegative, signed, rounded, signedRounded } from '../src/shared/lib/decimal.js'
import { statusOf, noticeText, typeOf, dayOf, OrderHistoryRow, TradeHistoryRow } from '../src/features/account/blotter/History.jsx'
import { pickDay } from '../src/features/account/blotter/DateRange.jsx'

// The history tabs show the exchange's own records, and the promise is that
// every figure on them is the exchange's figure. These are the ways that could
// quietly stop being true.

describe('an exchange figure on screen', () => {
  it('keeps every digit, with no float in between', () => {
    // 0.1 + 0.2 is where a float would show itself; these never add.
    expect(exact('0.00781901')).toBe('0.00781901')
    expect(exact('170.86194')).toBe('170.86194')
    expect(exact('-0.91539999')).toBe('-0.91539999')
    expect(exact('9007199254740993.123456789')).toBe('9,007,199,254,740,993.123456789')
  })

  it('drops only zeros that do not change the value, and groups thousands', () => {
    expect(exact('1.37570')).toBe('1.3757')
    expect(exact('79244.10000')).toBe('79,244.1')
    expect(exact('0.00000')).toBe('0')
    expect(exact('-0')).toBe('0')
    expect(exact('25')).toBe('25')
    expect(exact('007.50')).toBe('7.5')
  })

  it('shows the placeholder for anything that is not a plain decimal', () => {
    for (const bad of ['', 'NaN', '1e5', 'abc', null, undefined, 5]) {
      expect(exact(bad)).toBe('-')
    }
  })

  it('knows zero and a loss when it sees them', () => {
    expect(isZero('0.00000')).toBe(true)
    expect(isZero('0.001')).toBe(false)
    expect(isNegative('-0.0025')).toBe(true)
    expect(isNegative('-0.000')).toBe(false)
    expect(signed('0.02021000')).toBe('+0.02021')
    expect(signed('-0.27324000')).toBe('-0.27324')
  })
})

describe('an order outcome in words', () => {
  const o = (over) => ({ kind: 'order', executed_qty: '0', ...over })

  it('says a partial fill where it happened', () => {
    expect(statusOf(o({ status: 'CANCELED' }))).toBe('Cancelled')
    expect(statusOf(o({ status: 'CANCELED', executed_qty: '4.3' }))).toBe('Partly Filled, Cancelled')
    expect(statusOf(o({ status: 'EXPIRED' }))).toBe('Expired')
    expect(statusOf(o({ status: 'FILLED', executed_qty: '25' }))).toBe('Filled')
  })

  it('names an order the exchange no longer lists', () => {
    expect(statusOf(o({ status: 'GONE' }))).toBe('Cancelled or Expired')
    // A word this build has not met is shown as sent, not hidden.
    expect(statusOf(o({ status: 'SOMETHING_NEW' }))).toBe('SOMETHING_NEW')
  })

  // Hyperliquid states an outcome in its own words, and every way it has of
  // cancelling or refusing ends the same way. Seen raw on the live venue as
  // minTradeNtlRejected and reduceOnlyCanceled.
  it('reads the words Hyperliquid uses for an outcome', () => {
    expect(statusOf(o({ status: 'filled' }))).toBe('Filled')
    expect(statusOf(o({ status: 'reduceOnlyCanceled' }))).toBe('Cancelled')
    expect(statusOf(o({ status: 'canceled', executed_qty: '4' }))).toBe('Partly Filled, Cancelled')
    expect(statusOf(o({ status: 'minTradeNtlRejected' }))).toBe('Rejected: under the minimum')
    expect(statusOf(o({ status: 'perpMarginRejected' }))).toBe('Rejected')
    expect(statusOf(o({ status: 'triggered' }))).toBe('Triggered')
  })

  // Hyperliquid has no market order: one goes out as a limit priced through
  // the book and sent immediate or cancel, and its price is only that bound.
  it('calls an immediate or cancel limit on Hyperliquid a market order', () => {
    expect(typeOf({ type: 'Limit', time_in_force: 'Ioc' })).toBe('Market')
    expect(typeOf({ type: 'Limit', time_in_force: 'FrontendMarket' })).toBe('Market')
    expect(typeOf({ type: 'Limit', time_in_force: 'Gtc' })).toBe('Limit')
    expect(typeOf({ type: 'Stop Market' })).toBe('Stop Market')
  })

  it('shows the word the venue sent for a type', () => {
    expect(typeOf({ type: 'Take Profit Market' })).toBe('Take Profit Market')
    expect(typeOf({ type: 'NEW_KIND' })).toBe('NEW_KIND')
  })
})

describe('what a tab says about its range', () => {
  it('has a sentence for every code the server sends', () => {
    for (const code of ['reading', 'read_failed', 'unsupported']) {
      const text = noticeText({ code, at_ms: 1789742280081 }, 'orders')
      expect(text).not.toBe('')
      // No dashes standing in for punctuation, per the project's copy rule.
      expect(text).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]|\\s-{2}\\s`))
    }
  })

  // Sent by the server and not shown: the first repeats the as of beside the
  // picker, and the second was asked to go.
  it('writes nothing for the codes it does not show', () => {
    expect(noticeText({ code: 'read_to', at_ms: 1 }, 'orders')).toBe('')
    expect(noticeText({ code: 'shown_from', at_ms: 1 }, 'orders')).toBe('')
    expect(noticeText({ code: 'unfilled_from', at_ms: 1 }, 'orders')).toBe('')
  })
})

describe('the history path', () => {
  it('carries the whole range and the cursor', () => {
    expect(historyPath('trades', { venue: 'hyperliquid', from: 10.7, to: 20, cursor: '5:BTCUSDT:9' }))
      .toBe('/api/history/trades?venue=hyperliquid&from=10&to=20&cursor=5%3ABTCUSDT%3A9')
    expect(historyPath('orders', { from: 1, to: 2 })).toBe('/api/history/orders?from=1&to=2')
  })
})

const TRADE = {
  id: '3305426234', order_id: '160260157235', symbol: 'XRPUSDT', side: 'buy',
  position_side: 'BOTH', price: '1.3757', qty: '124.2', quote_qty: '170.86194',
  commission: '0.03417238', commission_asset: 'USDT', realized_pnl: '0', maker: true,
  at_ms: 1789742280081,
}

const ORDER = {
  kind: 'order', id: '160265326120', symbol: 'XRPUSDC', side: 'sell', type: 'Stop Market',
  price: '0.0000', avg_price: '1.38220', trigger_price: '1.3826',
  orig_qty: '4.3', executed_qty: '4.3', status: 'triggered', reduce_only: true,
  close_position: true, created_ms: 1789743042306, updated_ms: 1789744190056,
  actual_order_id: '160265326120',
}

function panel() {
  return render(
    <Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />,
  )
}

// The mock is set up inside each test rather than in a beforeEach. Touching a
// mock from beforeEach made vitest report a rejection the component had already
// caught as a failure of the test (checked: the same test with the same mock
// passes when the reset is in its body).
describe('the history tabs', () => {
  afterEach(cleanup)

  // The price and size as the exchange wrote them; the money, value and fee,
  // to the cent, which is how a dollar amount is read, with the exchange's
  // own digits under the pointer.
  it('shows a trade with the exchange price and size as they came, and its money to the cent', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({
      rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: 1789742290000 },
    })
    panel()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(fetchHistory).toHaveBeenCalledWith('trades', expect.objectContaining({ venue: 'all' }))
    expect(screen.getByText('1.3757')).toBeInTheDocument()
    expect(screen.getByText('124.2')).toBeInTheDocument()
    expect(screen.getByText('170.86')).toBeInTheDocument()
    expect(screen.getByText('0.03')).toBeInTheDocument()
    expect(screen.getByText('Maker')).toBeInTheDocument()
  })

  it('asks for the range the picker names', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    panel()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Order History' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1D' })) })
    const { from, to } = fetchHistory.mock.calls.at(-1)[1]
    expect(to - from).toBe(24 * 60 * 60 * 1000)
  })

  it('shows a triggered stop with its trigger and what it filled at', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [ORDER], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    panel()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Order History' })) })
    expect(screen.getByText('Stop Market')).toBeInTheDocument()
    expect(screen.getByText('1.3826')).toBeInTheDocument()
    expect(screen.getByText('1.3822')).toBeInTheDocument()
    expect(screen.getByText('Triggered')).toBeInTheDocument()
  })

  // "None" is a claim about the account, and only made once the range was read.
  it('says there are none only when the range was read in full', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [], notices: [{ code: 'reading', venue: 'hyperliquid' }] })
    panel()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(screen.queryByText('No trades in this range.')).toBeNull()
    expect(screen.getByText(/Reading your trades from Hyperliquid/)).toBeInTheDocument()
    // The shape of the list rather than a sentence in an empty panel.
    expect(screen.getByRole('status', { name: 'Reading your trades' })).toHaveAttribute('aria-busy', 'true')

    cleanup()
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    panel()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(screen.getByText('No trades in this range.')).toBeInTheDocument()
  })

  it('says a failure is a failure', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockImplementation(() => Promise.reject(new Error('could not read your history')))
    panel()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Order History' })) })
    expect(screen.getByText('could not read your history')).toBeInTheDocument()
    expect(screen.queryByText('No orders in this range.')).toBeNull()
  })
})

describe('switching the range', () => {
  afterEach(cleanup)

  // The old range's rows must not stay on screen under the new range's label
  // while the new one is read.
  it('clears the rows and shows the skeleton until the new range lands', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(screen.getByText('170.86')).toBeInTheDocument()

    let answer
    fetchHistory.mockImplementation(() => new Promise((r) => { answer = r }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1D' })) })
    expect(screen.queryByText('170.86')).toBeNull()
    // Not at once: a read that answers quickly never shows it at all.
    expect(await screen.findByRole('status', { name: 'Reading your trades' })).toBeInTheDocument()

    await act(async () => { answer({ rows: [], notices: [], covered: { from_ms: 1, to_ms: 2 } }) })
    expect(screen.queryByRole('status', { name: 'Reading your trades' })).toBeNull()
    expect(screen.getByText('No trades in this range.')).toBeInTheDocument()
  })
})

describe('opening a history tab', () => {
  afterEach(cleanup)

  // Each tab is read the first time it is opened. An answer that comes back in
  // a few dozen milliseconds drew the skeleton for exactly that long and then
  // "No trades in this range.", a blink of rows that were never there.
  it('goes straight to the answer when it comes quickly, with no skeleton between', async () => {
    fetchHistory.mockClear()
    let answer
    fetchHistory.mockImplementation(() => new Promise((r) => { answer = r }))
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(screen.queryByRole('status', { name: 'Reading your trades' })).toBeNull()

    await act(async () => { answer({ rows: [], notices: [], covered: { from_ms: 1, to_ms: 2 } }) })
    expect(screen.queryByRole('status', { name: 'Reading your trades' })).toBeNull()
    expect(screen.getByText('No trades in this range.')).toBeInTheDocument()
  })
})

describe('the live tabs while the exchange is first asked', () => {
  afterEach(cleanup)

  it('draws the list shape rather than a claim of none', () => {
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} reading />)
    expect(screen.getByRole('status', { name: 'Reading your positions' })).toBeInTheDocument()
    expect(screen.queryByText('You have no open positions.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Open Orders/ }))
    expect(screen.getByRole('status', { name: 'Reading your orders' })).toBeInTheDocument()
  })

  it('says none once the exchange has answered', () => {
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    expect(screen.getByText('You have no open positions.')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Reading your positions' })).toBeNull()
  })
})

describe('the range dates', () => {
  afterEach(cleanup)

  // The span the server vouches for, which on a short history starts later
  // than the picker asked.
  it('show where the rows start and end', async () => {
    const from = new Date(2026, 6, 3, 23, 57).getTime()
    const to = new Date(2026, 9, 1, 0, 33).getTime()
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [TRADE], notices: [], covered: { from_ms: from, to_ms: to } })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(screen.getByRole('button', { name: `Start date, ${dayOf(from)}` })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `End date, ${dayOf(to)}` })).toBeInTheDocument()
    expect(dayOf(from)).toBe('03-07-2026')
  })

  // Before the server has read the account it vouches for nothing, and the
  // dates used to vanish with it: the rows were under a picker with no days
  // beside it. They are the window that was asked for until then.
  it('show the window asked for while the server vouches for none', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [TRADE], notices: [] })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    const { from, to } = fetchHistory.mock.calls.at(-1)[1]
    expect(screen.getByRole('button', { name: `Start date, ${dayOf(from)}` })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `End date, ${dayOf(to)}` })).toBeInTheDocument()
  })

  // Resting the pointer on the dates used to put up the time of the last read,
  // which nobody had asked for, over the control somebody was about to press.
  it('put up no tip when the pointer rests on them', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: Date.now() } })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    const start = screen.getByRole('button', { name: /^Start date/ })
    fireEvent.mouseEnter(start.parentElement)
    fireEvent.mouseEnter(start)
    await act(async () => { await new Promise((r) => setTimeout(r, 500)) })
    expect(screen.queryByText(/Read at/)).toBeNull()
  })

  // Each date opens a month. The start moves straight on to the end, and the
  // two days picked are the rows asked for, from the first one's midnight to
  // the last one's end.
  it('ask for the days picked on them, start then end', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [TRADE], notices: [] })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    const { from } = fetchHistory.mock.calls.at(-1)[1]
    // The range's own first day, as both start and end: it is in the month
    // that opens, and never a day in the future, whatever today is.
    const first = new Date(from)
    const a = new Date(first.getFullYear(), first.getMonth(), first.getDate())
    const b = a
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Start date/ })) })
    expect(screen.getByRole('dialog', { name: 'Pick the start date' })).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: dayOf(a) })) })
    expect(screen.getByRole('dialog', { name: 'Pick the end date' })).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: dayOf(b) })) })
    expect(screen.queryByRole('dialog')).toBeNull()
    const asked = fetchHistory.mock.calls.at(-1)[1]
    expect(asked.from).toBe(a.getTime())
    expect(asked.to).toBe(new Date(b.getFullYear(), b.getMonth(), b.getDate(), 23, 59, 59, 999).getTime())
    // A range of its own is none of the rolling ones.
    expect(screen.getByRole('button', { name: '1W' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('pickDay', () => {
  const at = (d, h = 0) => new Date(2026, 9, d, h).getTime()
  const end = (d) => new Date(2026, 9, d, 23, 59, 59, 999).getTime()

  it('moves only the edge picked, to the whole of the day', () => {
    expect(pickDay('start', at(5, 14), at(1), end(20))).toEqual({ from: at(5), to: end(20) })
    expect(pickDay('end', at(9, 3), at(1), end(20))).toEqual({ from: at(1), to: end(9) })
  })

  it('takes the other edge along rather than running backwards', () => {
    expect(pickDay('start', at(25), at(1), end(20))).toEqual({ from: at(25), to: end(25) })
    expect(pickDay('end', at(3), at(10), end(20))).toEqual({ from: at(3), to: end(3) })
  })
})

describe('going back to a range', () => {
  afterEach(cleanup)

  // Shown at once from what the tab already had, and refreshed underneath.
  it('shows the rows it already had while it asks again', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1D' })) })
    expect(screen.queryByText('170.86')).toBeNull()

    let answer
    fetchHistory.mockImplementation(() => new Promise((r) => { answer = r }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1W' })) })
    // No skeleton and no wait: the week it read before, straight away.
    expect(screen.getByText('170.86')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Reading your trades' })).toBeNull()
    await act(async () => { answer({ rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: 3 } }) })
    expect(screen.getByText('170.86')).toBeInTheDocument()
  })

  it('writes an untriggered close-position order as filled over amount', () => {
    render(<OrderHistoryRow o={{ ...ORDER, status: 'EXPIRED', executed_qty: '', orig_qty: '0.0', actual_order_id: '' }}
      venue="hyperliquid" tipFor={() => ({})} />)
    expect(screen.getByText('0 / Whole Position')).toBeInTheDocument()
  })
})

describe('the units on a history row', () => {
  afterEach(cleanup)

  it('names the coin on an amount and the stablecoin on value and pnl', () => {
    const { container } = render(
      <TradeHistoryRow t={{ ...TRADE, realized_pnl: '0.0273' }} venue="hyperliquid" tipFor={() => ({})}
        assetsFor={() => ({ base: 'XRP', quote: 'USDT' })} />,
    )
    const cells = [...container.querySelectorAll('.ord-row > span')].map((c) => c.textContent)
    expect(cells).toContain('124.2XRP')
    expect(cells).toContain('170.86USDT')
    expect(cells).toContain('+0.03USDT')
  })

  // A USDC contract settles in USDC, whatever the instrument list has loaded.
  it('reads the stablecoin from the name when there is no instrument', () => {
    const { container } = render(
      <TradeHistoryRow t={{ ...TRADE, symbol: 'BTCUSDC', realized_pnl: '-1.5' }} venue="hyperliquid" tipFor={() => ({})} />,
    )
    const cells = [...container.querySelectorAll('.ord-row > span')].map((c) => c.textContent)
    expect(cells).toContain('-1.50USDC')
  })

  it('names the coin on an order amount', () => {
    const { container } = render(
      <OrderHistoryRow o={{ ...ORDER, kind: 'order', type: 'LIMIT', executed_qty: '62', orig_qty: '62', close_position: false }}
        venue="hyperliquid" tipFor={() => ({})} assetsFor={() => ({ base: 'DOGE', quote: 'USDT' })} />,
    )
    const cells = [...container.querySelectorAll('.ord-row > span')].map((c) => c.textContent)
    expect(cells).toContain('62 / 62DOGE')
  })
})

describe('loading more', () => {
  afterEach(cleanup)

  // A refresh is a first page. Landing one after "Load more" took away the
  // pages somebody had asked for.
  it('is not undone by a refresh while a newer read is pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const second = { ...TRADE, id: '2', qty: '777' }
      fetchHistory.mockClear()
      fetchHistory.mockImplementation((_, args) => Promise.resolve(args.cursor
        ? { rows: [second], notices: [] }
        : { rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: 2 }, next: 'c1', pending: true }))
      render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Load more' })) })
      expect(screen.getByText('777')).toBeInTheDocument()
      const calls = fetchHistory.mock.calls.length
      await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
      expect(fetchHistory.mock.calls.length).toBe(calls)
      expect(screen.getByText('777')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the market filter', () => {
  afterEach(cleanup)

  it('asks for one market and lists every market the account has history on', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({
      rows: [TRADE], notices: [], covered: { from_ms: 1, to_ms: 2 }, symbols: ['BTCUSDT', 'XRPUSDT'],
    })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(fetchHistory.mock.calls.at(-1)[1].symbol).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Market' }))
    expect(screen.getByRole('option', { name: 'All Markets' })).toBeInTheDocument()
    // The picker chooses on mousedown, before the outside-click listener closes it.
    await act(async () => { fireEvent.mouseDown(screen.getByRole('option', { name: 'XRPUSDT' })) })
    expect(fetchHistory.mock.calls.at(-1)[1].symbol).toBe('XRPUSDT')
  })

  it('carries the market in the path', () => {
    expect(historyPath('orders', { venue: 'hyperliquid', symbol: 'XRPUSDT', from: 1, to: 2 }))
      .toBe('/api/history/orders?venue=hyperliquid&symbol=XRPUSDT&from=1&to=2')
  })
})

// Order and trade history cover every connected exchange in one list, the way
// the positions and open orders beside them do. Each row carries its own
// exchange's mark, and what a notice says names the exchange it is about.
describe('history across every connected exchange', () => {
  it('asks for every exchange, not the one selected', async () => {
    fetchHistory.mockClear()
    fetchHistory.mockResolvedValue({ rows: [], notices: [], covered: { from_ms: 1, to_ms: 2 } })
    render(<Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trade History' })) })
    expect(fetchHistory.mock.calls.at(-1)[1].venue).toBe('all')
    cleanup()
  })

  it('marks an order with the exchange it came from', () => {
    render(<OrderHistoryRow o={{ ...ORDER, venue: 'hyperliquid', symbol: 'XRPUSDC' }} venue="hyperliquid" tipFor={() => ({})} />)
    expect(screen.getByAltText('Hyperliquid')).toBeInTheDocument()
    cleanup()
  })

  // A list of fills reads by what was traded, so a trade wears its coin's logo,
  // as the watchlist does, and the exchange moves to the press's name.
  it('marks a trade with its coin, and names the exchange on the way to its chart', () => {
    const onVenue = vi.fn()
    const { container } = render(
      <TradeHistoryRow t={{ ...TRADE, venue: 'hyperliquid', symbol: 'XRPUSDC' }} venue="hyperliquid" onVenue={onVenue} tipFor={() => ({})} />,
    )
    expect(screen.queryByAltText('Hyperliquid')).toBeNull()
    expect(container.querySelector('.ord-coin-logo').getAttribute('src')).toBe('/api/coin-icon/XRP')
    fireEvent.click(screen.getByRole('button', { name: 'Chart XRPUSDC on Hyperliquid' }))
    expect(onVenue).toHaveBeenCalledWith('hyperliquid', 'XRPUSDC')
    cleanup()
  })

  it('names the exchange a notice is about', () => {
    expect(noticeText({ code: 'reading', venue: 'hyperliquid' }, 'trades')).toMatch(/from Hyperliquid/)
    expect(noticeText({ code: 'read_failed', venue: 'hyperliquid' }, 'trades')).toMatch(/^Hyperliquid could not be reached/)
  })
})

// Trade History says what each trade did to the position, the way
// Hyperliquid's own history does, rather than buy or sell.
describe('the direction of a trade', () => {
  it('shows what the trade did to the position', () => {
    render(<TradeHistoryRow t={{ ...TRADE, side: 'sell', dir: 'Close Long' }} venue="hyperliquid" tipFor={() => ({})} />)
    expect(screen.getByText('Close Long')).toBeInTheDocument()
    expect(screen.queryByText('sell')).toBeNull()
    cleanup()
  })

  it('keeps a flip in the venue words', () => {
    render(<TradeHistoryRow t={{ ...TRADE, side: 'sell', dir: 'Long > Short' }} venue="hyperliquid" tipFor={() => ({})} />)
    expect(screen.getByText('Long > Short')).toBeInTheDocument()
    cleanup()
  })

  it('falls back to the side where nothing says, in the same case', () => {
    render(<TradeHistoryRow t={{ ...TRADE, side: 'buy' }} venue="hyperliquid" tipFor={() => ({})} />)
    expect(screen.getByText('Buy')).toBeInTheDocument()
    cleanup()
  })

  // Title case, as Hyperliquid writes it: Close Long, not CLOSE LONG.
  it('is not shouted', () => {
    render(<TradeHistoryRow t={{ ...TRADE, side: 'sell', dir: 'Close Long' }} venue="hyperliquid" tipFor={() => ({})} />)
    expect(screen.getByText('Close Long')).toHaveClass('hist-dir')
    cleanup()
  })

  // The words say which way it went; the colour on the row is what it made.
  it('is written in one colour, and the realized pnl wears the green or red', () => {
    const { container } = render(
      <TradeHistoryRow t={{ ...TRADE, side: 'sell', dir: 'Close Long', symbol: 'BTCUSDC', realized_pnl: '-1.5' }} venue="hyperliquid" tipFor={() => ({})} />,
    )
    const dir = screen.getByText('Close Long')
    expect(dir).not.toHaveClass('long')
    expect(dir).not.toHaveClass('short')
    expect(container.querySelector('.hist-pnl.down').textContent).toBe('-1.50USDC')
    cleanup()
  })

  it('puts a fill that made nothing on a grey pill', () => {
    const { container } = render(<TradeHistoryRow t={{ ...TRADE, realized_pnl: '0' }} venue="hyperliquid" tipFor={() => ({})} />)
    expect(container.querySelector('.hist-pnl.zero').textContent).toBe('0.00USDT')
    cleanup()
  })
})

describe('money on a history row', () => {
  it('is written to the cent, rounded half away from zero on the digits', () => {
    expect(rounded('11838.8')).toBe('11,838.80')
    expect(rounded('0.004759')).toBe('0.00')
    expect(rounded('0.006801')).toBe('0.01')
    expect(rounded('1.005')).toBe('1.01')
    expect(rounded('-1.005')).toBe('-1.01')
    expect(rounded('0.999')).toBe('1.00')
    expect(rounded('999999.995')).toBe('1,000,000.00')
    expect(rounded('9007199254740993.125')).toBe('9,007,199,254,740,993.13')
    expect(rounded('')).toBe('-')
  })

  it('keeps the sign of a loss too small to reach a cent', () => {
    expect(signedRounded('-0.00266')).toBe('-0.00')
    expect(signedRounded('0.000141')).toBe('+0.00')
    expect(signedRounded('0.024799')).toBe('+0.02')
    expect(signedRounded('-0.0485')).toBe('-0.05')
    expect(signedRounded('0')).toBe('0.00')
  })
})

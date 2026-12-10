import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { useFire } from '../src/features/ticket/useFire.js'
import PairSelect from '../src/shared/ui/PairSelect.jsx'

vi.mock('../src/shared/api/market.js', () => ({
  loadSymbols: () => Promise.resolve([
    { symbol: 'BTCUSDC', base: 'BTC', quote: 'USDC' },
    { symbol: 'HYPEUSDC', base: 'HYPE', quote: 'USDC' },
    { symbol: 'SOLUSDC', base: 'SOL', quote: 'USDC' },
  ]),
}))

afterEach(cleanup)

// The ticket followed whichever chart was pressed last, so a desk with a BTC
// chart and a HYPE chart sent the form's Buy to the one clicked a moment ago.
// It has a pair of its own now, one of the charts', and its form sends on it,
// at its leverage and its price, while a click on a chart still goes to that
// chart's market.

const account = () => ({
  gate: () => false,
  venue: 'hyperliquid',
  connectedVenues: ['hyperliquid'],
  stale: false,
  positions: {},
  balances: {},
  collateral: () => ({ free: 1000 }),
  notice: vi.fn(),
  place: vi.fn(() => Promise.resolve()),
  orders: {},
})

const inst = { BTCUSDC: { quote: 'USDC', tick_size: 1 }, HYPEUSDC: { quote: 'USDC', tick_size: 0.001 } }

const fireOn = (acct, { staged = null, setStaged = vi.fn(), stageOrder = vi.fn() } = {}) => renderHook(() => useFire({
  account: acct,
  // The chart pressed last is on HYPE.
  activeSymbol: 'HYPEUSDC',
  live: () => ({ price: 40, series: null, quote: null, fundingBySym: {} }),
  leverage: 3,
  // The ticket is on BTC.
  ticket: {
    symbol: 'BTCUSDC',
    live: () => ({ price: 60000, series: null, quote: null, fundingBySym: {} }),
    leverage: 10,
  },
  instBySym: inst, sizeUsd: '100', me: { authed: true },
  setConnectVenue: vi.fn(), setShowExchanges: vi.fn(),
  staged, setStaged, sending: false, setSending: vi.fn(),
  sendingRef: { current: false }, discardPlan: vi.fn(),
  draftFor: () => null, setDraftFor: vi.fn(), stageOrder,
})).result

describe('the ticket\'s own pair', () => {
  it('is what the form sends on, at its own leverage, not the chart pressed last', () => {
    const acct = account()
    const result = fireOn(acct)
    act(() => { result.current.fireNow('long', 'market') })
    expect(acct.place).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'BTCUSDC', leverage: 10 }))
  })

  it('caps the form\'s size at its own leverage', () => {
    const acct = account()
    const result = renderHook(() => useFire({
      account: acct, activeSymbol: 'HYPEUSDC',
      live: () => ({ price: 40, series: null, quote: null, fundingBySym: {} }),
      leverage: 20,
      ticket: { symbol: 'BTCUSDC', live: () => ({ price: 60000 }), leverage: 2 },
      instBySym: inst, sizeUsd: '5000', me: { authed: true },
      setConnectVenue: vi.fn(), setShowExchanges: vi.fn(),
      staged: null, setStaged: vi.fn(), sending: false, setSending: vi.fn(),
      sendingRef: { current: false }, discardPlan: vi.fn(),
      draftFor: () => null, setDraftFor: vi.fn(), stageOrder: vi.fn(),
    })).result
    act(() => { result.current.fireNow('long', 'market') })
    expect(acct.place).not.toHaveBeenCalled()
    expect(acct.notice).toHaveBeenCalledWith(expect.stringContaining('more than 2x can carry'))
  })

  it('leaves a click on a chart aimed at that chart', () => {
    const acct = account()
    const stage = vi.fn()
    const result = fireOn(acct, { stageOrder: stage })
    act(() => { result.current.fireArmed('long', 'limit', 39) })
    expect(stage).toHaveBeenCalledWith('long', 'limit', 39)
    expect(acct.place).not.toHaveBeenCalled()
  })

  it('keeps a plan arranged on another chart when the form sends', async () => {
    const acct = account()
    const plan = { venue: 'hyperliquid', symbol: 'HYPEUSDC', side: 'long', mode: 'limit', entry: 39, notional: 100 }
    const setStaged = vi.fn()
    const result = fireOn(acct, { staged: plan, setStaged })
    await act(async () => { result.current.fireNow('long', 'market') })
    const update = setStaged.mock.calls.at(-1)[0]
    expect(update(plan)).toBe(plan)
  })
})

describe('the ticket\'s pair picker', () => {
  it('lists only the charts\' pairs, with nothing to widen it', async () => {
    const { container } = render(
      <PairSelect symbol="BTCUSDC" onPick={() => {}} venue="hyperliquid" only={['HYPEUSDC', 'BTCUSDC']} />,
    )
    fireEvent.click(container.querySelector('.pair-select-btn'))
    await waitFor(() => expect([...container.querySelectorAll('.sym-row .sr-sym')].map((n) => n.textContent))
      .toEqual(['HYPEUSDC', 'BTCUSDC']))
    expect(container.querySelector('.pair-link')).toBeNull()
  })
})

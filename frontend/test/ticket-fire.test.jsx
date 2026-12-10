import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useFire } from '../src/features/ticket/useFire.js'

/**
 * An order refused for having no amount says so, and asks for the box the
 * amount goes in to be put on screen: the ticket can be hidden from the
 * chart's tab, and a refusal naming a box nobody can see leaves nowhere to
 * type.
 */
const account = {
  gate: () => false,
  venue: 'hyperliquid',
  connectedVenues: ['hyperliquid'],
  stale: false,
  positions: {},
  balances: {},
  collateral: () => ({ free: 100 }),
  notice: vi.fn(),
  place: vi.fn(() => Promise.resolve()),
  orders: {},
}

const fireWith = (sizeUsd, onNoSize, stageOrder = vi.fn()) => renderHook(() => useFire({
  account, activeSymbol: 'BTCUSDC', live: () => ({ price: 60000, series: null, quote: null, fundingBySym: {} }),
  instBySym: { BTCUSDC: { quote: 'USDC', tick_size: 1 } },
  leverage: 10, sizeUsd, me: { authed: true },
  setConnectVenue: vi.fn(), setShowExchanges: vi.fn(),
  staged: null, setStaged: vi.fn(), sending: false, setSending: vi.fn(),
  sendingRef: { current: false }, discardPlan: vi.fn(),
  draftFor: () => null, setDraftFor: vi.fn(), stageOrder,
  onNoSize,
})).result

describe('an order with no amount', () => {
  it('asks for the ticket to be shown', () => {
    const onNoSize = vi.fn()
    const result = fireWith('', onNoSize)
    act(() => { result.current.fireArmed('long', 'market') })
    expect(account.notice).toHaveBeenCalledWith('Please enter an order amount')
    expect(onNoSize).toHaveBeenCalledTimes(1)
  })
})

describe('the classic form', () => {
  it('sends a limit at the price it names, at once, with no target or stop of its own', () => {
    account.place.mockClear()
    const stage = vi.fn()
    const result = fireWith('100', undefined, stage)
    act(() => { result.current.fireNow('long', 'limit', 59000) })
    expect(stage).not.toHaveBeenCalled()
    expect(account.place).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDC', side: 'long', type: 'limit', price: 59000, notional: 100, tp: 0, sl: 0,
    }))
  })

  it('keeps a limit past the market a limit, where a chart click makes it a stop', () => {
    account.place.mockClear()
    const result = fireWith('100')
    act(() => { result.current.fireNow('long', 'limit', 61000) })
    expect(account.place).toHaveBeenCalledWith(expect.objectContaining({ type: 'limit', price: 61000 }))
  })

  it('sends a market order with no price', () => {
    account.place.mockClear()
    const result = fireWith('100')
    act(() => { result.current.fireNow('short', 'market') })
    expect(account.place).toHaveBeenCalledWith(expect.objectContaining({ side: 'short', type: 'market', price: 0 }))
  })

  // Ticked, the form's TP/SL boxes go with the order, as an exchange's own
  // form sends them.
  it('sends the target and stop typed into the TP/SL boxes', () => {
    account.place.mockClear()
    const result = fireWith('100')
    act(() => { result.current.fireNow('long', 'limit', 59000, { tp: 62000, sl: 57000 }) })
    expect(account.place).toHaveBeenCalledWith(expect.objectContaining({
      type: 'limit', price: 59000, tp: 62000, sl: 57000,
    }))
  })

  // A box left empty is no level of this order's, so whatever the position
  // already holds stays, rather than being sent as a zero that takes it off.
  it('keeps the position\'s own stop when only the target is typed', () => {
    account.place.mockClear()
    const result = renderHook(() => useFire({
      account: {
        ...account,
        positions: { 'hyperliquid:BTCUSDC': { symbol: 'BTCUSDC', venue: 'hyperliquid', side: 'long', size: 0.01, entry: 58000 } },
        orders: { a: { symbol: 'BTCUSDC', venue: 'hyperliquid', purpose: 'sl', trigger_price: 56000, reduce_only: true } },
      },
      activeSymbol: 'BTCUSDC', live: () => ({ price: 60000, series: null, quote: null, fundingBySym: {} }),
      instBySym: { BTCUSDC: { quote: 'USDC', tick_size: 1 } },
      leverage: 10, sizeUsd: '100', me: { authed: true },
      setConnectVenue: vi.fn(), setShowExchanges: vi.fn(),
      staged: null, setStaged: vi.fn(), sending: false, setSending: vi.fn(),
      sendingRef: { current: false }, discardPlan: vi.fn(),
      draftFor: () => null, setDraftFor: vi.fn(), stageOrder: vi.fn(),
    })).result
    act(() => { result.current.fireNow('long', 'market', undefined, { tp: 63000, sl: 0 }) })
    expect(account.place).toHaveBeenCalledWith(expect.objectContaining({ tp: 63000, sl: 56000 }))
  })

  it('leaves a first click on the chart arranging, not sending', () => {
    account.place.mockClear()
    const stage = vi.fn()
    const result = fireWith('100', undefined, stage)
    act(() => { result.current.fireArmed('long', 'limit', 59000) })
    expect(stage).toHaveBeenCalled()
    expect(account.place).not.toHaveBeenCalled()
  })
})

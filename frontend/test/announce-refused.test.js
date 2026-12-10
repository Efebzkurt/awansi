import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announceOrder, noteRefused, REFUSED_WAIT_MS } from '../src/features/account/announce.js'

// One press, one toast. Closing half of a $12 position on Hyperliquid was
// refused for the $10 minimum, and the press said so; the venue's stream also
// reported the same order rejected, with no reason, and a second red toast
// said "Order Rejected XRPUSDC" about the thing already explained. On the live
// venue the stream's report arrived before the press's answer.
describe('an order this tab was already told was refused', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const reject = (coid) => ({ status: 'rejected', coid, symbol: 'XRPUSDC' })

  it('is not announced when the press answers after the stream', () => {
    const toast = vi.fn()
    announceOrder(reject('aa11'), toast, vi.fn(), false, false, false)
    noteRefused('aa11')
    vi.advanceTimersByTime(REFUSED_WAIT_MS + 10)
    expect(toast).not.toHaveBeenCalled()
  })

  it('is not announced when the press answered first', () => {
    const toast = vi.fn()
    noteRefused('dd44')
    announceOrder(reject('dd44'), toast, vi.fn(), false, false, false)
    vi.advanceTimersByTime(REFUSED_WAIT_MS + 10)
    expect(toast).not.toHaveBeenCalled()
  })

  it('still announces a rejection nobody here was told about', () => {
    const toast = vi.fn()
    announceOrder(reject('bb22'), toast, vi.fn(), false, false, false)
    vi.advanceTimersByTime(REFUSED_WAIT_MS + 10)
    expect(toast).toHaveBeenCalledTimes(1)
  })
})

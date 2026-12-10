import { afterEach, describe, expect, it, vi } from 'vitest'

import { demoFetch, demoFrames, portfolio } from '../src/shared/api/demo.js'
import { dailyPnl } from '../src/features/profile/calendar.js'

// The demo account (`?as=demo` on the dev server) is for looking at the
// account half of the screen. Its one promise is that nothing pressed in it
// reaches the daemon, so an order placed there cannot become a real one.
describe('the demo account', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('refuses every write in the browser, without sending it', async () => {
    const sent = vi.fn()
    vi.stubGlobal('fetch', sent)
    for (const [url, method] of [
      ['/api/orders', 'POST'],
      ['/api/positions/hyperliquid/BTCUSDC/close', 'POST'],
      ['/api/orders/1?venue=hyperliquid', 'DELETE'],
      ['/api/workspace', 'PUT'],
    ]) {
      const r = await demoFetch(url, { method })
      expect(r.status).toBe(403)
      expect((await r.json()).error).toMatch(/Demo mode/)
    }
    expect(sent).not.toHaveBeenCalled()
  })

  it('answers the account reads itself, as the terminal account', async () => {
    const sent = vi.fn()
    vi.stubGlobal('fetch', sent)
    const me = await (await demoFetch('/api/me')).json()
    expect(me.authed).toBe(true)
    expect(me.user.id).toBeTruthy()
    expect(me.user.username).toBeUndefined()
    const ex = await (await demoFetch('/api/exchanges')).json()
    expect(ex.connected[0].status).toBe('ok')
    expect(sent).not.toHaveBeenCalled()
  })

  it('passes public reads through to the daemon', async () => {
    const sent = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', sent)
    await demoFetch('/api/candles?symbol=BTCUSDC')
    expect(sent).toHaveBeenCalledOnce()
  })

  it('has a past in both history tabs, filtered as the daemon would', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      tickers: [{ symbol: 'BTCUSDC', last: 100000 }, { symbol: 'ETHUSDC', last: 2000 }],
    })))
    const week = `from=${Date.now() - 8 * 86400e3}&to=${Date.now()}`
    const orders = (await (await demoFetch(`/api/history/orders?${week}`)).json()).rows
    expect(orders.length).toBeGreaterThan(5)
    expect(new Set(orders.map((o) => o.symbol))).toEqual(new Set(['BTCUSDC', 'ETHUSDC']))
    const btc = (await (await demoFetch(`/api/history/trades?${week}&symbol=BTCUSDC`)).json()).rows
    expect(btc.length).toBeGreaterThan(0)
    expect(btc.every((t) => t.symbol === 'BTCUSDC')).toBe(true)
    const none = (await (await demoFetch(`/api/history/orders?from=0&to=1`)).json()).rows
    expect(none).toEqual([])
  })

  it('prices its positions off the live market, and leaves out one with no price', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      tickers: [{ symbol: 'BTCUSDC', last: 100000 }],
    })))
    const frames = await demoFrames()
    const positions = frames.filter((f) => f.t === 'position').map((f) => f.position)
    expect(positions.map((p) => p.symbol)).toEqual(['BTCUSDC'])
    expect(positions[0].entry).toBe(98500)
    expect(positions[0].upnl).toBeCloseTo(1500 * 0.15)
    const legs = frames.filter((f) => f.t === 'order' && f.order.symbol === 'BTCUSDC')
    expect(legs.map((f) => f.order.purpose).sort()).toEqual(['entry', 'sl', 'tp'])
  })
})

// The profile page draws its Profit/Loss chart and its calendar from
// /api/portfolio. The demo did not answer it, so the request went to the
// daemon with no token and the page said "Please sign in to continue" under a
// signed in account, with an empty calendar beside it.
describe('the demo account on the profile page', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('answers the portfolio itself, every window, ending at the balance', async () => {
    const sent = vi.fn()
    vi.stubGlobal('fetch', sent)
    const r = await demoFetch('/api/portfolio')
    expect(r.status).toBe(200)
    const port = await r.json()
    expect(sent).not.toHaveBeenCalled()
    for (const w of ['day', 'week', 'month', 'all']) {
      expect(port[w].pnl.length).toBeGreaterThan(20)
      expect(port[w].value.length).toBe(port[w].pnl.length)
      expect(Number(port[w].value.at(-1)[1])).toBe(12480.55)
    }
  })

  it('fills the calendar with gains, losses and flat days, the same on every load', () => {
    const now = new Date(2026, 10, 5, 15, 0).getTime()
    const days = dailyPnl(portfolio(now), now)
    const month = [...days.entries()].filter(([k]) => k >= '2026-10-06')
    expect(month.length).toBeGreaterThanOrEqual(30)
    expect(month.some(([, v]) => v > 0)).toBe(true)
    expect(month.some(([, v]) => v < 0)).toBe(true)
    expect(month.some(([, v]) => v === 0)).toBe(true)
    expect(dailyPnl(portfolio(now), now)).toEqual(days)
  })
})

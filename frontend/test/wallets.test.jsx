import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import Wallets from '../src/features/wallets/Wallets.jsx'
import {
  MAX_WALLETS, addWallet, foldWallet, isAddress, labelOf, price, readWallets, removeWallet, summarize, usd, equityOf, spotPrices, spotWorth, totalOf,
} from '../src/features/wallets/wallets.js'
import { INFO_URL, readSpot, readState } from '../src/features/wallets/useWallets.js'

afterEach(cleanup)

const A = '0x' + 'ab'.repeat(20)
const B = '0x' + '12'.repeat(20)

// An account as Hyperliquid's clearinghouseState answers for it: a cross BTC
// long at 20x in a loss and an isolated ETH short in profit.
const STATE = {
  time: 1765400000000,
  marginSummary: { accountValue: '1250000.5', totalMarginUsed: '400000' },
  assetPositions: [
    {
      type: 'oneWay',
      position: {
        coin: 'ETH', szi: '-100', entryPx: '3500', positionValue: '340000', unrealizedPnl: '10000',
        marginUsed: '44000', liquidationPx: '4100', leverage: { type: 'isolated', value: 10 },
      },
    },
    {
      type: 'oneWay',
      position: {
        coin: 'BTC', szi: '88.88', entryPx: '68866', positionValue: '5785000', unrealizedPnl: '-335800',
        marginUsed: '289250', liquidationPx: '66000', leverage: { type: 'cross', value: 20 },
        returnOnEquity: '-1.0976',
      },
    },
  ],
}

describe('the list of wallets', () => {
  it('takes an address in any case and keeps it in lower case', () => {
    expect(isAddress(A.toUpperCase().replace('0X', '0x'))).toBe(true)
    expect(isAddress('0x1234')).toBe(false)
    expect(isAddress('ab'.repeat(21))).toBe(false)
    const got = addWallet([], `  ${A.toUpperCase().replace('0X', '0x')} `, ' Flood ')
    expect(got.list).toEqual([{ address: A, name: 'Flood' }])
  })

  it('says why an address cannot be added', () => {
    expect(addWallet([], '').error).toMatch(/Paste an address/)
    expect(addWallet([], 'flood').error).toMatch(/not a Hyperliquid address/)
    expect(addWallet([{ address: A, name: '' }], A).error).toMatch(/already/)
    const full = Array.from({ length: MAX_WALLETS }, (_, i) => ({ address: `0x${String(i).padStart(40, '0')}`, name: '' }))
    expect(addWallet(full, B).error).toMatch(/holds 12/)
  })

  it('reads a stored list safely: bad, repeated and extra entries dropped', () => {
    const raw = [{ address: A, name: 'x'.repeat(50) }, { address: A }, { address: 'nope' }, null, { address: B, folded: true }]
    expect(readWallets(raw)).toEqual([{ address: A, name: 'x'.repeat(32) }, { address: B, name: '', folded: true }])
    expect(readWallets('nonsense')).toEqual([])
  })

  it('removes and folds by address', () => {
    const list = [{ address: A, name: '' }, { address: B, name: '' }]
    expect(removeWallet(list, A.toUpperCase().replace('0X', '0x'))).toEqual([{ address: B, name: '' }])
    const folded = foldWallet(list, B, true)
    expect(folded[1]).toEqual({ address: B, name: '', folded: true })
    expect(foldWallet(folded, B, false)[1]).toEqual({ address: B, name: '' })
  })

  it('names a wallet by its name, or the ends of its address', () => {
    expect(labelOf({ address: A, name: 'Flood' })).toBe('Flood')
    expect(labelOf({ address: A, name: '' })).toBe('0xabab…abab')
  })
})

describe('reading an account', () => {
  it('lists the positions largest first, each with its value and return on margin', () => {
    const s = summarize(STATE)
    expect(s.equity).toBe(1250000.5)
    expect(s.upnl).toBe(-325800)
    expect(s.positions.map((p) => p.coin)).toEqual(['BTC', 'ETH'])
    const [btc, eth] = s.positions
    expect(btc).toMatchObject({ long: true, qty: 88.88, entry: 68866, leverage: 20, liq: 66000 })
    expect(btc.value).toBeCloseTo(5785000)
    // The venue's own figure where it states one, as its app shows it.
    expect(btc.roe).toBeCloseTo(-1.0976)
    // Where it does not, the profit over the margin put in: for isolated, what
    // is held less the profit on it.
    expect(eth).toMatchObject({ long: false, qty: 100, leverage: 10 })
    expect(eth.roe).toBeCloseTo(10000 / 34000)
    expect(s.exposure).toBeCloseTo(6125000)
  })

  it('reads an account with nothing open as empty, not as an error', () => {
    const s = summarize({ marginSummary: { accountValue: '0' }, assetPositions: [] })
    expect(s.positions).toEqual([])
    expect(s.equity).toBe(0)
  })

  it('writes amounts and prices short', () => {
    expect(usd(-335800, true)).toBe('-$335.8K')
    expect(usd(47100, true)).toBe('+$47.1K')
    expect(usd(5785000)).toBe('$5.79M')
    expect(usd(512.4)).toBe('$512')
    expect(price(68866.5)).toBe('68,866.5')
    expect(price(0.0123456)).toBe('0.0123456')
    expect(price(0)).toBe('-')
  })

  it('asks Hyperliquid for the account by POST to the public info endpoint', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(STATE) })
    await readState(A, fetchFn)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(INFO_URL)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ type: 'clearinghouseState', user: A })
  })
})

// The widget with its list held the way App holds it.
function Desk({ start = [], onChart = null }) {
  const [wallets, setWallets] = useState(start)
  return (
    <Wallets
      frame={{ id: 'wallets', title: 'Wallets' }}
      wallets={wallets}
      setWallets={setWallets}
      onChart={onChart}
    />
  )
}

describe('the wallets widget', () => {
  it('adds a wallet from the form and shows what it holds', async () => {
    const fetchFn = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(STATE) })
    const onChart = vi.fn()
    render(<Desk onChart={onChart} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add a wallet' }))
    fireEvent.change(screen.getByLabelText('wallet address'), { target: { value: A } })
    fireEvent.change(screen.getByLabelText('name for the wallet'), { target: { value: 'Flood' } })
    fireEvent.click(screen.getByRole('button', { name: 'Follow' }))

    expect(screen.getByRole('region', { name: 'Flood' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('$1.25M')).toBeInTheDocument())
    expect(fetchFn).toHaveBeenCalledWith(INFO_URL, expect.objectContaining({ method: 'POST' }))
    expect(screen.getByText('Long 20x')).toBeInTheDocument()
    expect(screen.getByText('Short 10x')).toBeInTheDocument()
    expect(screen.getByText('-$325.8K')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'chart BTC' }))
    expect(onChart).toHaveBeenCalledWith('BTCUSDC')
  })

  it('refuses an address that is not one, and says why', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(STATE) })
    render(<Desk />)
    fireEvent.click(screen.getByRole('button', { name: 'Add a wallet' }))
    fireEvent.change(screen.getByLabelText('wallet address'), { target: { value: 'flood' } })
    fireEvent.click(screen.getByRole('button', { name: 'Follow' }))
    expect(screen.getByRole('alert')).toHaveTextContent('not a Hyperliquid address')
    expect(screen.getByLabelText('wallet address')).toHaveAttribute('aria-invalid', 'true')
  })

  it('says when an account could not be read, and folds and removes a wallet', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 429 })
    render(<Desk start={[{ address: A, name: 'Flood' }]} />)
    await waitFor(() => expect(screen.getByText(/Could not be read: Hyperliquid answered 429/)).toBeInTheDocument())
    const name = screen.getByRole('button', { name: 'Flood' })
    expect(name).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(name)
    expect(name).toHaveAttribute('aria-expanded', 'false')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'stop following Flood' })) })
    expect(screen.queryByRole('region', { name: 'Flood' })).toBeNull()
  })

  it('names a market without charting it where the desk is not on Hyperliquid', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(STATE) })
    render(<Desk start={[{ address: A, name: 'Flood' }]} />)
    await waitFor(() => expect(screen.getByText('BTC')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'chart BTC' })).toBeNull()
  })
})

// The order is the user's, put right the way the watchlist's is: the pen opens
// edit mode, and a wallet is carried to its place there.
describe('putting the wallets in order', () => {
  const CARD_H = 60
  const addr = (i) => `0x${String(i + 1).repeat(40)}`
  const NAMES = ['One', 'Two', 'Three', 'Four']
  const four = NAMES.map((name, i) => ({ address: addr(i), name }))
  const order = () => Array.from(document.querySelectorAll('.wal-card'), (r) => r.getAttribute('aria-label'))

  let rect
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: () => Promise.resolve(STATE) })
    // jsdom lays nothing out: each card is given the box it would have.
    rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      if (this.hasAttribute?.('data-reorder-row')) {
        const i = Array.from(this.parentNode.querySelectorAll('[data-reorder-row]')).indexOf(this)
        return { top: i * CARD_H, bottom: (i + 1) * CARD_H, height: CARD_H, left: 0, right: 300, width: 300 }
      }
      return { top: -100, bottom: 1000, height: 1100, left: 0, right: 300, width: 300 }
    })
  })
  afterEach(() => rect.mockRestore())

  it('offers the pen only once there are two wallets to order', () => {
    render(<Desk start={four.slice(0, 1)} />)
    expect(screen.queryByLabelText('edit the order')).toBeNull()
  })

  it('carries the fourth wallet up to second with a mouse', () => {
    render(<Desk start={four} />)
    fireEvent.click(screen.getByLabelText('edit the order'))
    const card = screen.getByRole('region', { name: 'Four' })
    const y = 3 * CARD_H + 10
    fireEvent.pointerDown(card, { pointerType: 'mouse', button: 0, clientX: 50, clientY: y })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: y - 10 }) })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: y - 2 * CARD_H }) })
    expect(card).toHaveClass('reorder-carried')
    act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 50, clientY: y - 2 * CARD_H }) })
    expect(order()).toEqual(['One', 'Four', 'Two', 'Three'])
  })

  it('carries nothing out of edit mode', () => {
    render(<Desk start={four} />)
    const card = screen.getByRole('region', { name: 'Four' })
    fireEvent.pointerDown(card, { pointerType: 'mouse', button: 0, clientX: 50, clientY: 190 })
    act(() => { fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 50, clientY: 20 }) })
    act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 50, clientY: 20 }) })
    expect(order()).toEqual(NAMES)
  })

  it('moves a wallet one place with Alt and an arrow', () => {
    render(<Desk start={four} />)
    fireEvent.click(screen.getByLabelText('edit the order'))
    fireEvent.keyDown(screen.getByRole('button', { name: 'Three' }), { key: 'ArrowUp', altKey: true })
    expect(order()).toEqual(['One', 'Three', 'Two', 'Four'])
    fireEvent.keyDown(screen.getByRole('button', { name: 'One' }), { key: 'ArrowUp', altKey: true })
    expect(order()).toEqual(['One', 'Three', 'Two', 'Four'])
  })

  it('shuts the cards while editing and opens them again after, without folding any', () => {
    render(<Desk start={four} />)
    const name = screen.getByRole('button', { name: 'Two' })
    expect(name).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByLabelText('edit the order'))
    fireEvent.click(name)
    fireEvent.click(screen.getByLabelText('done editing'))
    expect(name).toHaveAttribute('aria-expanded', 'true')
  })
})

// A trader keeps profit on spot, so the perps account alone can be a small
// part of what they hold: one wallet read $238K in perps with $1.43M of USDC
// on spot. The card shows both, and on a unified account, where that spot
// USDC is the perps' margin, does not count it twice.
describe('equity, perps and spot', () => {
  // spotMetaAndAssetCtxs, cut down: HYPE trades against USDC, MAX does not.
  const META = [
    {
      tokens: [{ name: 'USDC', index: 0 }, { name: 'HYPE', index: 150 }, { name: 'MAX', index: 7 }],
      universe: [{ name: '@107', tokens: [150, 0], index: 107 }, { name: '@9', tokens: [7, 150], index: 9 }],
    },
    [{ coin: '@107', midPx: '40.5', markPx: '40.4' }, { coin: '@9', midPx: '0.1' }],
  ]
  const SPOT = { balances: [{ coin: 'USDC', total: '1434930.12' }, { coin: 'HYPE', total: '100' }, { coin: 'MAX', total: '2000000' }] }

  it('prices a spot token off its USDC market, and USDC at a dollar', () => {
    const p = spotPrices(META)
    expect(p.get('USDC')).toBe(1)
    expect(p.get('HYPE')).toBe(40.5)
    expect(p.has('MAX')).toBe(false)
  })

  it('values what an account holds on spot, leaving out what has no price', () => {
    expect(spotWorth(SPOT, spotPrices(META))).toEqual({ value: 1434930.12 + 4050, usdc: 1434930.12 })
  })

  // The figures of two wallets read on 2026-12-11, against the total
  // Hyperliquid itself gave for each.
  it('takes the total from Hyperliquid, and names what perps and spot leave out', () => {
    // Kept apart: $1.30M perps, $363K spot, and $1.57M on the other perp
    // exchanges and in staked HYPE.
    const eq = equityOf({ equity: 1304200, upnl: 0 }, { value: 363200, mode: 'disabled', total: 3236000 })
    expect(eq).toEqual({ total: 3236000, perps: 1304200, spot: 363200, other: 3236000 - 1304200 - 363200, unified: false })
  })

  it('does not count a unified account\'s open profit on top of the spot that holds it', () => {
    // $1.44M of spot USDC with $1.59M open on its shorts: Hyperliquid's total
    // is the spot and the staked HYPE, $2.03M, not $3.03M.
    const eq = equityOf({ equity: 238900, upnl: 1586638 }, { value: 1435900, mode: 'unifiedAccount', total: 2026700 })
    expect(eq.total).toBe(2026700)
    expect(eq.perps).toBeNull()
    expect(eq.other).toBeCloseTo(2026700 - 1435900, 6)
    expect(eq.unified).toBe(true)
  })

  it('adds up perps and spot where Hyperliquid gave no total, and names no remainder', () => {
    const eq = equityOf({ equity: 1000, upnl: 0 }, { value: 500, mode: '', total: NaN })
    expect(eq).toEqual({ total: 1500, perps: 1000, spot: 500, other: 0, unified: false })
  })

  it('reads Hyperliquid\'s total off the latest point of the day', () => {
    const portfolio = [['day', { accountValueHistory: [[1, '10.5'], [2, '2026700.25']] }], ['week', {}]]
    expect(totalOf(portfolio)).toBe(2026700.25)
    expect(totalOf(null)).toBeNaN()
  })

  it('has nothing to say until spot has been read', () => {
    expect(equityOf({ equity: 1, upnl: 0 }, undefined)).toBeNull()
  })

  it('asks an account its mode once, and its spot and total every round', async () => {
    const asked = []
    const fetchFn = vi.fn(async (_url, init) => {
      const body = JSON.parse(init.body)
      asked.push(body.type)
      const reply = body.type === 'spotMetaAndAssetCtxs' ? META
        : body.type === 'userAbstraction' ? 'unifiedAccount'
          : body.type === 'portfolio' ? [['day', { accountValueHistory: [[1, '2026700']] }]] : SPOT
      return { ok: true, json: () => Promise.resolve(reply) }
    })
    const modes = {}
    const first = await readSpot([A], modes, fetchFn)
    expect(first[A].mode).toBe('unifiedAccount')
    expect(first[A].usdc).toBeCloseTo(1434930.12, 2)
    expect(first[A].total).toBe(2026700)
    await readSpot([A], modes, fetchFn)
    expect(asked.filter((t) => t === 'userAbstraction')).toHaveLength(1)
    expect(asked.filter((t) => t === 'spotClearinghouseState')).toHaveLength(2)
    expect(asked.filter((t) => t === 'portfolio')).toHaveLength(2)
  })
})

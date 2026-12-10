import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import Balance from '../src/features/account/Balance.jsx'

// The other wallets open in a menu under the header. They used to unroll
// inline, inside the strip, and pushed every header control sideways.

// Two venues, so the menu has something to switch between; the second is not
// a real exchange.
const balances = {
  other: {
    venue: 'other',
    assets: [{ asset: 'USDT', total: 120.5 }, { asset: 'USDC', total: 30 }],
  },
  hyperliquid: { venue: 'hyperliquid', asset: 'USDC', assets: [{ asset: 'USDC', total: 42 }] },
}

function strip() {
  return render(
    <Balance balances={balances} total={192.5} venue="other" streams={{}} connected={2} />,
  )
}

afterEach(cleanup)

describe('the connected exchanges menu', () => {
  it('opens as a menu outside the strip and lists every wallet with the total', () => {
    const { container } = strip()
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(screen.getByLabelText('show connected exchanges'))

    const menu = screen.getByRole('menu')
    expect(menu.className).toContain('bal-menu')
    // Nothing new in the strip itself: the header keeps the shape it had.
    expect(container.querySelectorAll('.bals > .bal')).toHaveLength(1)

    const rows = [...menu.querySelectorAll('.bal-row')].map((r) => r.textContent)
    expect(rows).toEqual([
      'Other$150.50USDT$120.50USDC$30.00',
      'Hyperliquid$42.00USDC$42.00',
      'Total$192.50',
    ])
  })

  it('names an exchange once and lists its assets under it', () => {
    // An exchange holding USDT and USDC used to be two rows that each named
    // it, which read as two exchanges.
    strip()
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    const menu = screen.getByRole('menu')
    const heads = [...menu.querySelectorAll('.bal-venue-head')].map((h) => h.textContent)
    expect(heads).toEqual(['Other$150.50', 'Hyperliquid$42.00'])
    const first = menu.querySelector('.bal-venue')
    const subs = [...first.querySelectorAll('.bal-sub')].map((s) => s.textContent)
    expect(subs).toEqual(['USDT$120.50', 'USDC$30.00'])
  })

  it('shuts on Escape, on a press outside, and on the switch again', () => {
    strip()
    const open = () => fireEvent.click(screen.getByLabelText('show connected exchanges'))

    open()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()

    open()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()

    open()
    fireEvent.click(screen.getByLabelText('hide connected exchanges'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens with a single exchange connected', () => {
    // The switch used to be drawn only from two rows up, so one key holding
    // one asset had no menu at all.
    render(
      <Balance
        balances={{ hyperliquid: balances.hyperliquid }}
        total={42}
        venue="hyperliquid"
        streams={{}}
        connected={1}
      />,
    )
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    const menu = screen.getByRole('menu')
    expect(menu.textContent).toContain('Connected exchanges')
    const rows = [...menu.querySelectorAll('.bal-row')].map((r) => r.textContent)
    expect(rows).toEqual(['Hyperliquid$42.00USDC$42.00', 'Total$42.00'])
  })
})

describe('the total in the header', () => {
  // The strip carries the total across every exchange, under its own name.
  // It used to be the selected exchange's figure under the exchange's name,
  // with the total behind a hover; each exchange's own figure is in the menu.
  function strip2(props = {}) {
    const { container } = render(
      <Balance
        balances={balances}
        total={192.5}
        venue="other"
        streams={{}}
        connected={2}
        tipFor={(t) => ({ 'data-tip': t })}
        {...props}
      />,
    )
    return container.querySelector('.bals > .bal')
  }
  const shown = (fig) => fig.querySelector('.bal-face:not(.bal-hidden)').textContent

  it('draws one figure, not a second one for the total', () => {
    strip2()
    expect(document.querySelectorAll('.bals > .bal')).toHaveLength(1)
  })

  it('shows the total balance, hovered or not, and not an exchange name', () => {
    const fig = strip2()
    expect(shown(fig)).toBe('Balance$192.50')
    fireEvent.mouseEnter(fig)
    expect(shown(fig)).toBe('Balance$192.50')
    fireEvent.mouseLeave(fig)
    expect(shown(fig)).toBe('Balance$192.50')
  })

  it('does not put the total in a tooltip', () => {
    const fig = strip2()
    fireEvent.mouseEnter(fig)
    expect(fig.getAttribute('data-tip') || '').not.toContain('192.50')
  })

  it('says which exchange could not be read on the total', () => {
    const fig = strip2({
      balances: { ...balances, hyperliquid: { venue: 'hyperliquid', error: 'down' } },
    })
    fireEvent.mouseEnter(fig)
    expect(fig.getAttribute('data-tip')).toBe('hyperliquid could not be read')
  })
})

describe('switching exchange from the menu', () => {
  function withSelect(venue = 'hyperliquid') {
    const picked = []
    render(
      <Balance
        balances={balances}
        total={192.5}
        venue={venue}
        streams={{}}
        connected={2}
        onSelect={(v) => picked.push(v)}
      />,
    )
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    return picked
  }

  it('switches to the exchange of the row pressed and shuts the menu', () => {
    const picked = withSelect('other')
    fireEvent.click(screen.getByRole('menuitem', { name: /^Hyperliquid/ }))
    expect(picked).toEqual(['hyperliquid'])
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('marks the exchange already selected', () => {
    withSelect('other')
    const current = screen.getAllByRole('menuitem')
      .filter((r) => r.getAttribute('aria-current') === 'true')
      .map((r) => r.textContent)
    expect(current).toEqual(['Other$150.50USDT$120.50USDC$30.00'])
  })

  it('sends nothing when the selected exchange is pressed again', () => {
    const picked = withSelect('other')
    fireEvent.click(screen.getByRole('menuitem', { name: /^Other/ }))
    expect(picked).toEqual([])
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

// A manual Hyperliquid account keeps xyz apart. Its USDC line was the sum of
// the two, so the menu never said that $0 of it could back a Tesla order.
describe('a Hyperliquid account with xyz held apart', () => {
  const split = {
    hyperliquid: {
      venue: 'hyperliquid', asset: 'USDC', equity: 6.36,
      assets: [{ asset: 'USDC', total: 6.36 }],
      dexes: [{ dex: '', equity: 5.36, free: 5.36 }, { dex: 'xyz', equity: 1, free: 1 }],
    },
  }
  const open = (balances) => {
    render(<Balance balances={balances} total={6.36} venue="hyperliquid" streams={{}} connected={1} />)
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    return [...screen.getByRole('menu').querySelectorAll('.bal-sub')].map((s) => s.textContent)
  }

  it('lists Crypto and xyz as two balances under it', () => {
    expect(open(split)).toEqual(['Crypto$5.36', 'xyz$1.00'])
  })

  it('keeps the one asset line where the two are one balance', () => {
    expect(open({ hyperliquid: { ...split.hyperliquid, shared: true } })).toEqual(['USDC$6.36'])
  })
})

// The move between them lives in this menu, under the two figures it changes,
// rather than as a third button beside Deposit and Withdraw.
describe('moving USDC from the balance menu', () => {
  const hl = {
    hyperliquid: {
      venue: 'hyperliquid', asset: 'USDC', assets: [{ asset: 'USDC', total: 5 }],
      dexes: [{ dex: '', equity: 5, free: 5 }, { dex: 'xyz', equity: 0, free: 0 }],
    },
  }

  it('opens the move and shuts the menu', () => {
    const onMove = vi.fn()
    render(<Balance balances={hl} total={5} venue="hyperliquid" streams={{}} connected={1} onMove={onMove} />)
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    fireEvent.click(screen.getByText('Move USDC Between Accounts'))
    expect(onMove).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('is not offered where nothing needs moving', () => {
    render(<Balance balances={hl} total={5} venue="hyperliquid" streams={{}} connected={1} />)
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    expect(screen.queryByText(/Move USDC/)).toBeNull()
  })

  it('sits in Hyperliquid\'s own block, not under every exchange', () => {
    const two = { ...hl, propr: { venue: 'propr', asset: 'USDC', assets: [{ asset: 'USDC', total: 5000 }] } }
    render(<Balance balances={two} total={5} venue="hyperliquid" streams={{}} connected={2} onMove={() => {}} />)
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    const block = screen.getByText('Move USDC Between Accounts').closest('.bal-venue-block')
    expect(block).not.toBeNull()
    expect(block.querySelector('.bal-venue').textContent).toMatch(/^Hyperliquid/)
  })
})

describe('an account the total leaves out', () => {
  // Propr's money is the firm's and never joins the total. While it is the
  // selected account the header shows its figure alone, and the menu carries
  // what the caller draws under its row: the challenge's rules.
  const both = {
    hyperliquid: { venue: 'hyperliquid', asset: 'USDC', assets: [{ asset: 'USDC', total: 5.32 }] },
    propr: { venue: 'propr', asset: 'USDC', assets: [{ asset: 'USDC', total: 4999.81 }] },
  }
  const apart = new Set(['propr'])

  const header = (container) => container.querySelector('.bal-total .bal-face:not(.bal-hidden)').textContent

  it('shows only the selected one\'s balance under Balance', () => {
    const { container } = render(
      <Balance balances={both} total={5.32} apart={apart} venue="propr" streams={{}} connected={2} />,
    )
    expect(container.querySelectorAll('.bals > .bal')).toHaveLength(1)
    expect(header(container)).toBe('Balance$4,999.81')
  })

  it('shows the total while another account is selected', () => {
    const { container } = render(
      <Balance balances={both} total={5.32} apart={apart} venue="hyperliquid" streams={{}} connected={2} />,
    )
    expect(header(container)).toBe('Balance$5.32')
  })

  // Under the venue's row, in its block, rather than inside it: the row is a
  // button that switches to the exchange, and Propr's block carries a select
  // of its own (the challenge traded), which no button may hold. The row
  // itself still switches.
  it('draws what a venue carries under its own row, and the row still switches', () => {
    const picked = []
    render(
      <Balance balances={both} total={5.32} apart={apart} venue="hyperliquid" streams={{}} connected={2}
        onSelect={(v) => picked.push(v)}
        under={{ propr: <div data-testid="rules">Drawdown</div> }} />,
    )
    fireEvent.click(screen.getByLabelText('show connected exchanges'))
    const rules = screen.getByTestId('rules')
    expect(rules.closest('.bal-venue-block').textContent).toMatch(/^Propr/)
    expect(rules.closest('button')).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Propr/ }))
    expect(picked).toEqual(['propr'])
  })
})

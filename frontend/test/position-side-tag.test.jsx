import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import Blotter from '../src/features/account/Blotter.jsx'

/**
 * The side of a position as a tag beside its market: B on green for a long,
 * S on red for a short. The phone's position card leads with it, in front of
 * the pair, with the P&L across from it (styles/phone/blotter.css); the desk
 * keeps its buy and sell column and does not draw the tag.
 */
const POS = {
  venue: 'hyperliquid', symbol: 'ETHUSDC', side: 'buy', qty: 1, entry: 2000, mark: 1900,
  leverage: 5, liq: 1640, margin_mode: 'cross', margin: 400, upnl: -100, at_ms: 1, opened_ms: 1,
}

const row = (positions) => render(
  <Blotter orders={{}} positions={positions} venue="hyperliquid" dpFor={() => 1} freeFor={() => 500} tiersFor={() => []} />,
).container

describe('the side tag on a position', () => {
  afterEach(cleanup)

  it('is B on the long colour for a long', () => {
    const tag = row([POS]).querySelector('.pos-sym .pos-side-tag')
    expect(tag).toHaveTextContent('B')
    expect(tag).toHaveClass('side-tag', 'long')
  })

  it('is S on the short colour for a short', () => {
    const tag = row([{ ...POS, side: 'sell', upnl: 100 }]).querySelector('.pos-sym .pos-side-tag')
    expect(tag).toHaveTextContent('S')
    expect(tag).toHaveClass('side-tag', 'short')
  })
})

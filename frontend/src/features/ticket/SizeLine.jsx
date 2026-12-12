import { useLayoutEffect, useRef } from 'react'
import StopTrack from '../../shared/ui/StopTrack.jsx'

// The size line: a share of what can be put on at the leverage set, 0% to
// 100%, dragged or picked at a stop. The ticket draws it under its size
// field, and the header draws the same line while the ticket is hidden, for
// somebody who aims every order on the chart and only ever touched the line.
// One component, so the two can never size differently.

// The stops on the line: shares of what can be put on at the leverage set.
const SIZE_STOPS = [0, 0.25, 0.5, 0.75, 1]

// A rung's ceiling at or above this is no ceiling. A margin table's top rung
// has none, and the server sends that as the largest number a float holds,
// which the dialog printed as a thirty digit limit on Hyperliquid's XRP.
const UNCAPPED = 1e15

// The largest position the exchange allows at a multiplier, in the quote
// currency, or 0 where it has not said or sets no limit. The same reading of
// the ladder as domain.PositionCap on the server: the biggest rung that still
// permits it.
export const positionCap = (tiers, lev) => {
  const most = (tiers || []).reduce(
    (m, t) => (t.max_leverage >= lev && t.max_notional > m ? t.max_notional : m), 0)
  return most >= UNCAPPED ? 0 : most
}

// What 100% leaves for the fill: a taker's fee, and a little for a market
// order or a breakout landing past the price it was sized at. The fee is the
// 0.05% the liquidation estimate assumes; the slip is 0.2%.
const TAKER_FEE = 0.0005
const FILL_SLIP = 0.002

/**
 * The largest notional free margin pays for at a leverage, with the fee on it
 * and room for the fill to land a little worse.
 *
 * Free times leverage, which it was, is a size whose margin is every cent
 * free and whose fee is then paid out of nothing: a breakout on Propr at
 * 100% and 2x, 0.2016 BTC on 4,780 free, was refused at its level with
 * "insufficient balance", four dollars short. A venue judges the order with
 * its fee on, so the far end of the track has to as well.
 */
export const affordableAt = (free, lev) => {
  if (!(free > 0)) return 0
  const l = lev || 1
  return ((free * l) / (1 + l * TAKER_FEE)) * (1 - FILL_SLIP)
}

/**
 * Everything this balance can put on at this leverage: the far end of the
 * size line, and the same number its 100% stop lands on. Zero while there is
 * no balance to size against, which is what hides the line, a line whose far
 * end is unknown is a line that cannot be read.
 *
 * Available margin, not equity. Equity is the whole account, and the margin
 * behind an open position is part of it, so with half the account already at
 * work, 50% named a notional that had already been spent and 100% named one
 * the venue would refuse. Sized against what is actually free, the stops mean
 * what they say at every point in a session: 100% is the rest of it.
 *
 * And never past what the exchange allows at this multiplier. The venue caps
 * the position at each leverage, and a balance that could afford more is
 * still refused above it, so the smaller of the two is the far end.
 */
export function buyingPowerOf(free, leverage, instrument) {
  const affordable = affordableAt(free, leverage)
  const cap = positionCap(instrument?.leverage_tiers, leverage || 1)
  return cap > 0 && affordable > cap ? cap : affordable
}

export default function SizeLine({
  instrument, balance, leverage, qty, onQty, disabled = false, className = '',
}) {
  const buyingPower = buyingPowerOf(balance?.free, leverage, instrument)
  const notional = Number(qty) || 0

  // Whether a percent lands where the size already is, so its stop can say so.
  // Toleranced against the track's own step rather than to the cent: the dot
  // cannot stop on 250.00 when the step is 2.50.
  const pctOn = (p) => buyingPower > 0
    && Math.abs(notional - buyingPower * p) <= Math.max(0.01, buyingPower * 0.001)

  // A share of what is left to trade with, at the chosen leverage, expressed
  // as the notional it buys.
  //
  // Floored to the cent rather than rounded to it. Rounding goes up half the
  // time, and at 100% up is over: a notional a hundredth above what the
  // account can carry is an order the ticket offered and the venue refuses.
  const sizeFor = (pct) => {
    const usd = Math.floor(buyingPower * pct * 100) / 100
    return usd > 0 ? usd.toFixed(2) : ''
  }

  // The share the size was last set to on the line, by a stop or a drag, and
  // the size that set it. While the size is still that figure, the share is
  // what was chosen and the figure follows the balance. Free margin moves with
  // an open position's profit every tick, so a 100% kept as the figure it
  // first named was a size the account could no longer carry a moment later,
  // and the ticket warned "That needs 2,415.10 USDC of margin and you have
  // 2,405.71" about a number it had picked itself. A typed size, or one set
  // anywhere else, is a figure, and stays put.
  const picked = useRef(null)
  const pick = (pct, size) => {
    picked.current = size ? { pct, size } : null
    onQty(size)
  }
  // Before paint, so a frame never shows the new Avbl beside the old size,
  // which flashed the warning under the ticket on every tick down.
  useLayoutEffect(() => {
    const p = picked.current
    if (!p) return
    if (qty !== p.size) {
      picked.current = null
      return
    }
    const next = sizeFor(p.pct)
    // Nothing free for the moment leaves the size where it was rather than
    // emptying it: the share comes back with the balance.
    if (!next || next === qty) return
    picked.current = { pct: p.pct, size: next }
    onQty(next)
    // sizeFor is buyingPower read through a closure: the two deps are it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyingPower, qty])

  if (!(buyingPower > 0)) return null
  return (
    <StopTrack
      small
      marks={false}
      className={className}
      min={0}
      max={buyingPower}
      /* A thousand stops across the range: fine enough that the dot lands
         where it is put, coarse enough not to fight the cent. */
      step={buyingPower / 1000}
      value={Math.min(notional, buyingPower)}
      t={Math.min(notional, buyingPower) / buyingPower}
      disabled={disabled}
      onChange={(v) => pick(v / buyingPower, v.toFixed(2))}
      label="order size"
      stops={SIZE_STOPS.map((p) => ({
        key: p,
        t: p,
        label: `${p * 100}%`,
        on: pctOn(p),
        onPick: () => pick(p, sizeFor(p)),
      }))}
    />
  )
}

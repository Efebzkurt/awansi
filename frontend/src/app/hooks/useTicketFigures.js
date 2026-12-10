// The figures the ticket and the header read off the account for the charted
// market: its instrument with the real leverage ceiling, whether an order could
// go anywhere, which exchange mark the header wears, and the balance it sizes
// against.

import { useMemo } from 'react'

export function useTicketFigures({ me, account, instBySym, activeSymbol }) {
  // The instrument the ticket is sizing against, with the real leverage ceiling
  // merged in where we have one.
  //
  // Only ever raises the public figure. In the component body rather than inline in the JSX, because
  // a hook inside a conditional branch of the render is a hook whose call order
  // changes with the data.
  //
  // The ladder rides along on the same object, as `leverage_tiers`, for the
  // leverage dialog's maximum position at the multiplier chosen.
  const activeInstrument = useMemo(() => {
    const inst = instBySym[activeSymbol]
    const real = account.levLimits[activeSymbol]
    const tiers = account.levTiers[activeSymbol]
    if (!inst || (!real && !tiers)) return inst
    return {
      ...inst,
      ...(real ? { max_leverage: real } : {}),
      ...(tiers ? { leverage_tiers: tiers } : {}),
    }
  }, [instBySym, activeSymbol, account.levLimits, account.levTiers])

  // Whether an order could actually go anywhere.
  //
  // Two conditions, each with its own sentence on screen, because they are
  // fixed in two different places: a daemon with an account, then a key for
  // the exchange the ticket is pointed at. A single disabled button covering
  // them is a button whose reason for being disabled the user has to guess.
  const canTrade = useMemo(() => {
    if (!me.authed) return false
    return !!account.venue && account.connectedVenues.includes(account.venue)
  }, [me.authed, account.venue, account.connectedVenues])

  // What the ticket sizes against: the line of the selected exchange's balance
  // that this market actually margins in.
  //
  // A market draws on its own quote asset's line of the balance, so an account
  // holding none of it has nothing available on the
  // first of those. Sizing every market against one figure offered money that
  // the symbol on screen could not reach.
  const sizingBalance = useMemo(
    () => account.collateral(activeInstrument?.quote, activeInstrument?.dex || ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [account.balances, account.venue, activeInstrument?.quote, activeInstrument?.dex],
  )

  // How the charted market is margined, as the venue reports it.
  //
  // Empty where the venue has not said, which is before the signed read lands. The ticket draws no control then,
  // rather than showing one of two words it would be guessing between.
  const activeMarginMode = account.marginTypes?.[activeSymbol] || ''

  // Where the ticket's size would be liquidated is the ticket's own to work
  // out, at the live price it subscribes to, so the price never has to pass
  // through App. See ticketLiquidation, and LiveTicket in
  // features/market/live.jsx.

  return { activeInstrument, canTrade, sizingBalance, activeMarginMode }
}

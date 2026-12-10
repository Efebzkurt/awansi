// The ticket: arranging an order, sizing it, moving its levels, sending it.
//
// Everything a hand does to a trade before and after the exchange has it. One
// gesture at a time, and the state it needs is small: what is staged, and what
// is being dragged. Everything else it reads comes in as an argument.
//
// The one rule the whole file is built around is that there is a single path
// out of this terminal to an exchange. Every gesture that can open a position,
// the ticket's two buttons, W and S, an armed limit click, both right-click
// items, both buttons on the market strip, comes through fire, and there is
// no second path and no simulator behind one of them.
//
// Two kinds of thing live here and they are not the same. A plan is local:
// lines on the chart nobody is holding, which Escape throws away. A draft is a
// hand on a line the exchange already has, kept only until it answers. What
// distinguishes them decides whether letting go of a level sends anything.

import { useTicketState } from './useTicketState.js'
import { useLevelEdits } from './useLevelEdits.js'
import { useFire } from './useFire.js'

export function useTicket({
  // The account and the market the ticket is pointed at.
  account, activeSymbol, instBySym,
  // That market as it is right now, read when it is needed rather than handed
  // in on every frame: its price, its candles, its best bid and ask, which a
  // market order is estimated past, and every market's funding record, whose
  // mark is the venue's. See activeMarket in features/market/active.js.
  live,
  // What the ticket is set to, and who is setting it.
  leverage, sizeUsd, me,
  // And the way to ask for an exchange, which is what a refusal offers when the
  // account has not connected one.
  setConnectVenue, setShowExchanges,
  // Whether this is the phone, whose refusals name the tab the amount box is on.
  phone = false,
  // Called when an order is refused for having no amount, so the box to type
  // one into can be put on screen.
  onNoSize,
  // The ticket's own market, which its form sends on: {symbol, live, leverage}.
  // Every press aimed on a chart goes to that chart's, activeSymbol. See useFire.
  ticket = null,
}) {
const {
  staged, setStaged, sending, setSending, sendingRef, discardPlan,
  draftFor, setDraftFor, setAdded, unadd, focusOrder,
  restingOnChart, liqEstimate, stagedOn, positionOn,
} = useTicketState({
  account, activeSymbol, live, instBySym, leverage,
})

// Before fire rather than after it, because fire arranges a plan through
// stageOrder on the first click and a hook's arguments are read while the
// component renders.
const {
  flattenSymbol, resizeToRisk, stageOrder,
  dropLevel, moveEntry, cancelEntry, stageAmount, resizeToAmount, stageRisk,
  commitLevel, clearing, clearProtection, confirmClear, cancelClear,
  addLevels, sendAdded, discardAdded, sendLevelAt,
} = useLevelEdits({
  account, activeSymbol, live, sizeUsd,
  setStaged, setDraftFor, setAdded, unadd, stagedOn, positionOn,
})

const { maxNotional, arm, fireArmed, fireNow } = useFire({
  account, activeSymbol, live, instBySym,
  leverage, sizeUsd, me, setConnectVenue, setShowExchanges,
  staged, setStaged, sending, setSending, sendingRef, discardPlan,
  draftFor, setDraftFor, stageOrder, phone, onNoSize, ticket,
})

  return {
    staged, setStaged, draftFor, focusOrder,
    restingOnChart, stagedOn, positionOn, maxNotional, liqEstimate,
    arm, fireArmed, fireNow, flattenSymbol,
    stageOrder, stageAmount, stageRisk,
    resizeToRisk, resizeToAmount, dropLevel, moveEntry, cancelEntry,
    commitLevel, clearProtection, clearing, confirmClear, cancelClear,
    addLevels, sendAdded, discardAdded, sendLevelAt,
  }
}

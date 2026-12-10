// The one way an order leaves this terminal, and the arm that spends it.
// See the rule at the top of useTicket.js.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { fmt } from '../../shared/lib/format.js'
import { exitFor, exitLost, proposeLevels } from './position.js'
import { planEntry, sendingLevels } from './levels.js'
import { useArmedEntry } from './hotkeys.js'
import { nameOf } from '../../shared/lib/venues.js'
import { shownSymbol } from '../../shared/lib/symbol.js'
import { positionAt, protectionFor } from '../account/select.js'

/**
 * What a press with no size says.
 *
 * On the desk the amount box sits beside the chart, so asking for an amount is
 * enough. On a phone it is on another tab: the Chart tab has Long and Short but
 * no box, and a refusal that does not say where to type leaves somebody looking
 * for a field that is not on the screen.
 */
export function noSizeNotice(phone) {
  return phone
    ? 'Please enter an order amount in the Trade tab'
    : 'Please enter an order amount'
}

export function useFire({
  account, activeSymbol, live, instBySym,
  leverage, sizeUsd, me, setConnectVenue, setShowExchanges,
  staged, setStaged, sending, setSending, sendingRef, discardPlan,
  draftFor, setDraftFor, stageOrder, phone = false, onNoSize,
  // The ticket's own market, {symbol, live, leverage}, which the form's
  // presses go to. Absent, they go to the chart's like every other press.
  ticket = null,
}) {
/**
 * The one way an order leaves this terminal.
 *
 * Every gesture that can open a position comes through here, the ticket's
 * two buttons, W and S, an armed limit click, both right-click items, both
 * buttons on the market strip. There is no second path and no simulator
 * behind one of them: a click either sends an order to an exchange or says
 * why it did not.
 */
/**
 * The largest position this account can open at the leverage it is set to.
 *
 * Margin times leverage, and the margin is what the exchange says is free.
 * The ticket's percent buttons already size against this; what was missing is
 * what happens when somebody types past it, the venue refuses the order
 * with a code, which reads as a fault in the terminal rather than as an
 * account that cannot afford the trade.
 *
 * Zero when the balance is not known. A cap computed from a balance nobody
 * has read is a refusal invented here, and this terminal does not invent
 * refusals any more than it invents prices.
 */
const capOf = useCallback((sym, lev) => {
  // The line of the balance this market margins in, not the account's headline
  // figure: a market cannot reach another asset's balance, so a cap
  // computed from the wrong asset is a cap that lets through an order the venue
  // will refuse and refuses one it would have taken.
  const free = account.collateral(instBySym[sym]?.quote, instBySym[sym]?.dex || '')?.free
  if (!(free > 0) || !(lev > 0)) return 0
  return free * lev
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [account.balances, account.venue, instBySym])
const maxNotional = useMemo(() => capOf(activeSymbol, leverage), [capOf, activeSymbol, leverage])

// `direct` is the classic form's press: send now, at the price it names,
// rather than arranging a plan on the chart to be sent by a second click. It
// passes every gate the chart's clicks do, sign-in, connection, size, margin,
// the leverage cap; it only skips drawing lines first.
const fire = useCallback((side, orderMode, at, direct = false, boxes = null) => {
  // Which market this press is for. The form's is the ticket's own pair, at
  // that pair's leverage and price; every other press is aimed on a chart, at
  // the chart's market. They are one pair until the ticket is set to another
  // of the charts' pairs. See `ticket` in useTicket.
  const aim = direct && ticket ? ticket : null
  const symbol = aim ? aim.symbol : activeSymbol
  const market = aim ? aim.live : live
  const lev = aim ? aim.leverage : leverage
  const cap = aim ? capOf(symbol, lev) : maxNotional
  // What a send leaves staged: nothing, except a plan on another market than
  // the one the form just sent on, which is still somebody's work on a chart.
  const settled = (cur) => (aim && cur && cur.symbol !== symbol ? cur : null)
  // The first press arranges; the second one sends.
  //
  // Market entries used to skip this on the argument that they have no price
  // to arrange. They have the other two: a market order still leaves a target
  // and a stop behind it, and those are worth a look before the position
  // exists rather than after. So M, W, W, the first W draws the whole thing
  // at the live price, the second sends it, and Escape throws it away. The
  // entry goes on following the live price until it is sent, because that is
  // what a market order fills at; the target and the stop stay where they are.
  // See planEntry.
  const plan = direct ? null : staged
  // The plan this click is about, which is only the one on the market being
  // charted. A plan left on another symbol is not in the way of a new one
  // here, and clicking here must not be read as an answer to it.
  const planHere = plan && plan.symbol === symbol
  // Whether this click arranges rather than sends. Decided here and acted on
  // below, after the refusals: what an account cannot do it cannot do on
  // either click, and hearing it on the second one means hearing it after the
  // levels have been arranged around an order that was never going to leave.
  const arranging = !planHere && !direct

  // Signed in first, through the one gate, and the key after it: there is no
  // key to connect without an account to keep it on.
  // Every refusal below answers `false`: not spent, so the arm stays up.
  //
  // They used to answer nothing, which useArmedEntry cannot tell apart from an
  // order that went, and it puts a sticky arm down when a click is spent. So
  // a complaint about something else took the arm with it: press L, right
  // click, and the strip vanishes with a toast about the size, leaving nothing
  // on the chart, nothing armed and nothing to Escape out of. The click that
  // was refused has to leave the hand exactly where it was, because the whole
  // point of saying why is that the reader can fix it and click again.
  if (account.gate({
    to: 'trade',
    order: { symbol, side, type: orderMode === 'limit' ? 'limit' : 'market' },
  })) return false
  if (!account.venue || !account.connectedVenues.includes(account.venue)) {
    // Not the venue's name. What is selected here is only where the chart
    // draws from, and it defaults to one exchange for everybody, so naming
    // it turned a default into what reads as an instruction to use that
    // exchange. Any of the three will do, which is what the dialog offers.
    // With no key at all there is nothing to connect until money arrives, so
    // it asks for a deposit, and setShowExchanges opens the Deposit card.
    const keyed = account.connections?.some((c) => c.venue === 'hyperliquid')
    account.notice(keyed ? 'Connect an exchange before sending an order' : 'Deposit to start trading', {
      label: keyed ? 'Connect an exchange' : 'Deposit',
      onClick: () => { setConnectVenue(''); setShowExchanges(true) },
    })
    return false
  }
  if (account.stale) {
    // The state the ticket sizes against is not current, so the size it
    // computes is arithmetic on a guess. The server refuses this too; saying
    // it here saves a round trip and reads as the terminal knowing itself.
    account.notice(`The ${nameOf(account.venue)} connection is interrupted. Your balance and `
      + 'positions are not current, so orders are held until it is back')
    return false
  }

  // The charted market as it is at this click, not as it was at the last
  // render. See activeMarket.
  const { price: activePrice, series: activeSeries } = market()
  // A market plan goes at the live price, which is where it is drawn. See planEntry.
  const price = plan ? planEntry(plan, activePrice) : (isFinite(at) ? at : activePrice)
  const typed = plan ? plan.notional : Number(sizeUsd)
  // What a size on this market is denominated in, which is what every figure
  // in the refusals below has to be labelled with. The venue's own answer off
  // the instrument list, falling back to the assumption this terminal held
  // until USDC contracts joined it.
  const capAsset = instBySym[symbol]?.quote || 'USDC'

  // An order against the position already open on this market closes it, and
  // goes reduce-only. A plain order on the other side of a position is an exit
  // only for as long as the position is there: stopped out first, or sized past
  // it, and the same order opens the other way. Reduce-only is the venue
  // refusing that, so an exit stays an exit.
  //
  // Limits, the stops a limit click turns into, and market orders alike. A
  // market order against a position used to be left as it was, so a size typed
  // for the next trade and pressed on the other side closed the position and
  // opened the opposite one in the same fill. Turning a position around is a
  // decision of its own, and one press of the other side is not where it
  // should be made.
  const open = positionAt(account.positions, account.venue, symbol)
  const exit = exitFor(open, side, typed, price)
  const closing = Boolean(exit)
  // A close staged against a position that has closed since goes nowhere,
  // rather than out as the opposite trade. See exitLost.
  if (planHere && plan.side === side && exitLost(plan, open)) {
    setStaged(null)
    account.notice(`Your ${symbol} position closed, so the close staged against it was not sent`)
    return false
  }
  // An exit with no size typed takes the whole position, the way staging one
  // does. Asking for a size first would be asking for a number the position
  // already is.
  const size = typed > 0 ? typed : (exit ? exit.qty * price : 0)
  // Bigger than this leverage can carry.
  //
  // Said here, in the account's own numbers, rather than sent for the venue
  // to refuse: the exchange answers with a margin error that names neither
  // the size that would fit nor the thing to change, and somebody who has
  // just dragged a stop to size a trade is owed both.
  if (!(size > 0)) {
    // Said out loud rather than returning in silence, which from the chart
    // looks exactly like a click that missed, and said on the click that
    // arranges, not only on the one that sends. A plan drawn at no size is a
    // minute spent dragging a target and a stop around an order that is
    // refused the moment it is finished.
    account.notice(noSizeNotice(phone))
    // And the box it asks for, on screen: a refusal naming an amount box
    // that has been put away leaves nowhere to type it.
    onNoSize?.()
    return false
  }

  // Nothing in the asset this market margins in.
  //
  // Said on the click that arranges, for the same reason the size refusal
  // above is: a plan drawn against a balance that cannot back it is a minute
  // spent arranging an order that was never going to leave. And said here
  // rather than sent, because the venue answers with a margin refusal that
  // names neither the asset nor what to do about it.
  //
  // Only ever on a figure the venue actually gave us. An unread balance has no
  // available figure, and refusing from one would invent a refusal, which is
  // the thing this terminal does not do with prices either.
  const margined = account.collateral(capAsset, instBySym[symbol]?.dex || '')
  // Not for an exit, which releases margin rather than using it.
  if (!closing && margined && Number.isFinite(margined.free) && margined.free <= 0) {
    const dex = instBySym[symbol]?.dex || ''
    // A builder exchange's market on a manual account draws on that
    // exchange's own purse, which is filled by moving USDC across, not by a
    // deposit.
    account.notice(dex && !account.balances?.[account.venue]?.shared
      ? `You have no ${margined.asset} free on ${dex}, and that is what ${shownSymbol(symbol)} margins in. `
        + `Move ${margined.asset} to ${dex} with the transfer button beside Avbl on the ticket to trade it.`
      : `You have no ${margined.asset} free on ${nameOf(account.venue)}, and that is what `
        + `${symbol} margins in. Deposit ${margined.asset} to trade it.`)
    return false
  }

  // The other button, on a plan that is already arranged: nothing.
  //
  // It has been three things. It re-aimed the plan onto the other side, which
  // made a misclick a silent flip. It discarded, which made reaching for the
  // chart throw away the levels you had just arranged. Then it moved the plan
  // to the pointer, which read well and was the same mistake once more: it
  // spent the whole plot on the entry, so a press meant to drag the view
  // somewhere put the entry there instead.
  //
  // The entry moves by taking hold of its own line, the way the target and the
  // stop always have. That leaves every other press on the chart free to be
  // what it is everywhere else, a pan, which is what arranging a plan
  // actually needs, because arranging one means looking at it against the
  // chart. So this button says nothing, and the two that do say something are
  // the plan's own line and Escape.
  if (planHere && plan.side !== side) {
    // Not spent: the arm stays up, and the plan stays exactly as it is.
    return false
  }

  // Arranged rather than sent. Everything above refuses this click whichever
  // one it is; everything below is about the order itself.
  if (arranging) {
    stageOrder(side, orderMode, at)
    // Not spent: the arm stays up for the click that sends this.
    return false
  }

  // Left where it is on purpose, rather than moved up with the rest. The size
  // is the one thing arranging can change, typing what the stop is worth
  // sets it, so refusing to stage on a ticket that is too big would block
  // the gesture that brings it back under the cap.
  // A hair over the cap is not over the cap.
  //
  // maxNotional is free margin times leverage, and the ticket's 100% button
  // sizes to exactly that, so 100% lands precisely on the line. Free margin
  // is live: it re-arrives with every balance frame and drifts with fees,
  // funding and unrealised PnL. A downward tick of a cent between pressing the
  // button and clicking the chart made the size a cent too big, and this
  // refused the very number the ticket had just offered. There is no way for a
  // reader to act on that: the size they asked for is the size they were given.
  //
  // A fraction of a percent, because this is not the gate. The venue is, and it
  // knows the margin to the cent at the instant the order lands. What this
  // catches is a size typed with an extra digit, which is out by multiples and
  // not by a rounding tick.
  const CAP_SLACK = 1.005
  if (!closing && cap > 0 && size > cap * CAP_SLACK) {
    account.notice(
      `${fmt(size, 0)} ${capAsset} is more than ${lev}x can carry on this balance. `
      + `The most is ${fmt(cap, 0)} ${capAsset}: raise the leverage, or take a smaller size.`)
    return false
  }
  // Which order the click meant, from the side of the market it landed on.
  //
  // A click carries a direction and a price, and those two facts already name
  // the order type, there is nothing left to choose. A buy below the market
  // is a limit; the same buy above it is a stop entry, because an order to buy
  // higher than the price is only ever "get me in once it goes there". The
  // table is the definition rather than a convention of ours:
  //
  //                below the market      above the market
  //     buy        limit, the dip        stop, the breakout
  //     sell       stop, the breakdown   limit, the rip
  //
  // This used to be refused. A limit through the market fills at once at the
  // market price, so a click meant to rest an order above the market spent
  // money instead, and the terminal said "stop entries are not wired up
  // yet". They are now, and the click that always meant one now sends one.
  // A limit on the far side of the market is a stop on the chart, where the
  // line is a level to break. From the form it is what an exchange's own form
  // means by it: a limit, which fills at once up to that price.
  const through = !direct && orderMode === 'limit' && isFinite(price) && isFinite(activePrice)
    && (side === 'long' ? price > activePrice : price < activePrice)
  const type = orderMode === 'market' ? 'market' : (through ? 'stop' : 'limit')

  // The levels on the chart travel with the entry.
  //
  // This is the change that makes the chart mean what it draws. The ticket
  // used to send an entry alone and leave the two lines behind in the
  // browser, so a position opened from the chart arrived at the exchange with
  // no protection at all while the screen showed both levels.
  // Where the fallback levels come from depends on whether this entry is
  // opening a position or adding to one.
  //
  // Adding to one is the case that used to be wrong. The exchange nets both
  // fills into a single position at a blended entry, and it holds one target
  // and one stop against the whole of it. So the levels this order carries
  // are not its own, they are the position's, and sending them replaces what
  // is there. Proposing fresh ones off the new entry price offered levels for
  // a trade that does not exist and quietly moved the exits on the trade that
  // does, by a distance measured from the wrong price.
  //
  // So: what is already protecting the position, and only for a position that
  // does not exist yet, a proposal.
  const held = open ? protectionFor(account.orders, account.venue, symbol) : null
  const proposed = held?.tp > 0 || held?.sl > 0
    ? held
    : activeSeries ? proposeLevels(activeSeries, side, price) : { tp: 0, sl: 0 }
  // The staged order's own levels, exactly, including one taken off. Without a
  // plan, a draft from the chart's handles, and the fallback last. See
  // sendingLevels.
  // The form proposes no target or stop of its own. What its TP/SL boxes say
  // goes with the order, and a box left empty keeps what the position already
  // has; the rest is the lines on the chart, after. Which side of the entry
  // each has to be on is the server's to say, in the refusal's own words: the
  // boxes are typed before Buy or Sell is pressed, so the form cannot know.
  const levels = direct
    ? { tp: boxes?.tp > 0 ? boxes.tp : held?.tp || 0, sl: boxes?.sl > 0 ? boxes.sl : held?.sl || 0 }
    : sendingLevels(plan, draftFor(account.venue, symbol), proposed)

  // From here the plan belongs to the round trip, not to the arm. See the
  // effect below.
  sendingRef.current = true
  setSending(true)

  account.place({
    venue: account.venue,
    symbol,
    side,
    type,
    // A limit rests at its price; a stop is watched for at its trigger and
    // fires a market order when it gets there. Neither number is the other,
    // so only one of them is ever sent.
    price: type === 'limit' ? price : 0,
    trigger_price: type === 'stop' ? price : 0,
    // Never more than what is open, for an exit: past that, reduce-only has
    // nothing left to reduce and the venue refuses the lot.
    //
    // And in base units, the position's own. Sized in dollars, an exit is
    // turned back into a quantity at whatever price the server reads, and on a
    // market order that is its mark rather than this one: a tick higher, and
    // the whole of a 0.002 BTC position floors to 0.001 and half of it stays
    // open.
    ...(exit ? { qty: exit.qty } : { notional: size }),
    reduce_only: closing || undefined,
    leverage: lev,
    // No margin mode here. It is a per-market setting the user sets from the
    // ticket, where the venue's own answer is on screen, and an order that
    // changed it as a side effect would be altering an account setting nobody
    // asked it to. See Trader.SetMarginType.
    // An exit carries no levels of its own; the venue refuses a bracket on a
    // reduce-only order, and the position's protection is already resting.
    tp: closing ? 0 : levels.tp,
    sl: closing ? 0 : levels.sl,
  }).then(() => {
    // The plan has become an order. What the exchange reports is the record
    // from here, and a draft left behind would sit on top of it.
    setDraftFor(account.venue, symbol, null)
    setStaged(settled)
  }).catch(() => {
    // Refused. The plan goes with the toast that says why: leaving it up would
    // be the chart showing an order that does not exist anywhere.
    setStaged(settled)
  }).finally(() => {
    sendingRef.current = false
    setSending(false)
  })
  // setConnectVenue and setShowExchanges are useState setters and therefore
  // stable; the rule cannot see that through a parameter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [live, activeSymbol, sizeUsd, leverage, account, ticket?.symbol, ticket?.live, ticket?.leverage,
    me.authed, instBySym, draftFor, setDraftFor,
    staged, maxNotional, capOf, stageOrder, setStaged, setSending, sendingRef, phone])

// The hook owns the arm and hands back the way to spend it: a limit takes its
// price from a click on the chart, so that click comes back through here for a
// sticky arm to know it has been used up.
// A market order staged on the market being charted, which W and S send with or
// without M armed. Written every render, read when a key goes down.
const marketPlanned = useRef(false)
marketPlanned.current = staged?.mode === 'market' && staged.symbol === activeSymbol
const { arm, fire: fireArmed } = useArmedEntry(fire, true, discardPlan, marketPlanned)

// The plan lives as long as the arm does, or as long as the exchange takes.
//
// Escape already disarms, and a plan left on the chart after the arm is gone
// is two lines nobody can send and nobody asked to keep. Tying it to the arm
// rather than adding a second Escape handler means there is one way out of
// this state and it is the one already in the shortcut list.
//
// The second half is why `sending` is here. A sticky arm is put down the
// instant the order is sent, synchronously, inside fire: so this used to clear
// the plan while the request was still in the air, and the lines vanished for
// the length of a round trip and then reappeared as the order the venue had
// taken. Nothing was wrong and the chart spent a second saying otherwise,
// which on a screen whose whole claim is that it draws what the exchange
// holds is the worst second to get wrong.
//
// So while an order is out, the plan stays exactly where it was dropped and
// stays dotted, because dotted is the honest answer to "have you sent this?"
// until the venue has said yes. What clears it is the answer: the reply draws
// the order solid, or the refusal takes the lines down with the toast.
useEffect(() => {
  if (!arm && !sending) setStaged(null)
}, [arm, sending, setStaged])

// A close staged against a position that has since closed comes off the chart.
//
// Left up, it went on being drawn as an order, and the chart priced it as the
// opposite trade it would have become, a short with a liquidation price, for a
// plan whose send is refused. Not while it is at the exchange: an exit that
// fills closes its own position, and the answer is what takes its lines down.
// See exitLost.
useEffect(() => {
  if (!staged?.exit || sendingRef.current) return
  if (exitLost(staged, positionAt(account.positions, staged.venue, staged.symbol))) setStaged(null)
}, [staged, account.positions, sendingRef, setStaged])

  const fireNow = useCallback(
    (side, orderMode, price, levels) => fire(side, orderMode, price, true, levels),
    [fire],
  )

  return { maxNotional, arm, fireArmed, fireNow }
}

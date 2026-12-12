// The seven calls that reach an exchange on behalf of an order or a position:
// place, cancel, amend, close, move margin, and set the levels on a position or
// on an order. Each says it is working, says what the venue answered, and
// writes the answer into the orders it was given. See useAccount.js.

import { useCallback, useRef } from 'react'
import { latestOnly } from './latestOnly.js'
import { applyAmend, applyLevels, applyOrder, applyPosition, findOrderKey } from './reduce.js'
import { protectionFor } from './select.js'
import { noteRefused } from './announce.js'
import { levelsChangeTitle, levelsSaid } from '../ticket/levels.js'
import * as orderApi from '../../shared/api/orders.js'
import { newClientOrderID } from '../../shared/lib/clientOrderId.js'
import { shownSymbol } from '../../shared/lib/symbol.js'

export function useOrderActions({
  toast, dismiss, announceOnce, notice, hushLegs, hushEntry,
  setOrders, setPositions, ordersRef,
}) {
  /**
   * Send an order.
   *
   * The client order id is generated here and never reused: it is what makes a
   * retry resolve to the same order instead of a second position. The server
   * revalidates every number in this payload, these are what the ticket drew,
   * not what gets traded.
   */
  const place = useCallback(async (req) => {
    const coid = newClientOrderID()
    const pending = toast({ kind: 'working', title: 'Sending Order', detail: `${req.side} ${shownSymbol(req.symbol)}` })
    // An entry carrying a TP or SL rests a leg for each at the venue, and each
    // came down the stream as an Order Accepted of its own: three toasts for a
    // long with both levels on it. The entry's toast is the one that says so.
    const answered = req.tp > 0 || req.sl > 0 ? hushLegs(req.venue, req.symbol) : null
    try {
      const r = await orderApi.placeOrder({ ...req, coid })
      dismiss(pending)

      // The order the venue just took, drawn now rather than a round trip
      // later. Same reason protect does this below, a level that stays dashed
      // after the exchange has accepted it is the wrong kind of honest, and
      // here it is worse than dashed: the levels an order was arranged with are
      // on this reply and nowhere else until the ledger row reaches the
      // browser, so the chart filled the gap with a fresh proposal and labelled
      // the stop somebody had just dragged "not sent".
      if (r?.order && !r.duplicate) {
        const stamp = (o) => ({ ...o, venue: req.venue, symbol: req.symbol })
        setOrders((prev) => {
          let next = applyOrder(prev, req.venue, stamp(r.order))
          for (const leg of r.protection || []) {
            if (leg.status === 'rejected') continue
            next = applyOrder(next, req.venue, stamp(leg))
          }
          return next
        })
      }

      if (r?.duplicate) {
        toast({ kind: 'ok', title: 'Already Sent', detail: 'That order was already placed' })
      } else {
        // The reply is the venue's own answer, so this is a fact and not
        // optimism. Keyed on the order so the acknowledgement coming down the
        // stream a moment later does not say the same thing again.
        announceOnce(`open:${r?.order?.venue_order_id || coid}`, {
          kind: 'ok', title: 'Order Submitted',
          // Three shapes of order, three sentences. A stop is named for the
          // level it waits at, which is the only number it has.
          detail: `${req.side} ${shownSymbol(req.symbol)}${req.price
            ? ` at ${req.price}`
            : req.trigger_price ? ` on a stop at ${req.trigger_price}` : ' at market'}`,
        })
      }
      return r
    } catch (e) {
      dismiss(pending)
      noteRefused(e?.body?.coid)
      // The venue's own words. "Margin is insufficient" and "order would
      // immediately trigger" are different problems with different fixes.
      toast({ kind: 'error', title: 'Order Refused', detail: String(e.message || e) })
      throw e
    } finally {
      answered?.()
    }
  }, [toast, dismiss, announceOnce, hushLegs, setOrders])

  /**
   * Cancel a resting order.
   *
   * The id is whichever handle this tab has: ours when the order came out of
   * the history panel, the exchange's when it came down the private stream,
   * which is nearly always. The venue and symbol travel with it because the
   * exchange's id does not name either, and an order this terminal never
   * recorded, one placed in the exchange's own app, can only be found by
   * all three.
   */
  const cancel = useCallback(async (id, v, symbol) => {
    // Cancelling is a round trip to the exchange and used to say nothing at
    // all while it happened, so a slow one looked like a click that missed.
    const pending = toast({ kind: 'working', title: 'Cancelling Order', detail: shownSymbol(symbol) })
    try {
      const r = await orderApi.cancelOrder(id, v, symbol)
      dismiss(pending)
      announceOnce(`cancel:${r?.order?.venue_order_id || id}`, {
        kind: 'ok', title: 'Order Cancelled', detail: shownSymbol(symbol),
      })
    } catch (e) {
      dismiss(pending)
      toast({ kind: 'error', title: 'Could Not Cancel', detail: String(e.message || e) })
    }
  }, [toast, dismiss, announceOnce])

  // `share` is how much of the position to take off, between 0 and 1. It is a
  // share and not a size for the same reason the price is not sent: the browser
  // knows what was open when the last frame arrived, and the server asks the
  // venue what is open now.
  /**
   * Move or resize an order that has not filled.
   *
   * One call at the venue rather than a cancel and a replace: the order keeps
   * its id, its bracket stays attached to it, and a resize at an unchanged
   * price keeps whatever queue position the exchange gives it. Cancel-and-place
   * loses all three, and leaves a window with nothing resting.
   *
   * `change` carries only what is changing, {qty}, {price}, or both. The
   * server fills the rest in from its own record of the order and re-derives
   * every number against the venue's tick, step and minimums.
   */
  const amendOrder = useCallback(async (id, v, symbol, change) => {
    const pending = toast({ kind: 'working', title: 'Amending Order', detail: shownSymbol(symbol) })
    // On a venue that cannot move a conditional order this amendment is a
    // withdrawal and a placement, and both come back as news the reader did not
    // ask for. The toast below says what happened to their order.
    const answered = hushEntry(v, symbol)

    // Where it was, so a refusal can put it back. Read out of the map itself
    // rather than off a render: this is called from a mouseup, and the state
    // the chart is drawing at that moment is the only honest "before".
    let key = ''
    let before = null
    // The kind it was placed as, read now rather than in the updater below,
    // which React runs when it renders: an answer quicker than that render
    // found nothing to compare its own kind against.
    const wasKind = ordersRef.current[findOrderKey(ordersRef.current, v, id)]?.type
    setOrders((prev) => {
      key = findOrderKey(prev, v, id)
      before = key ? prev[key] : null
      // Drawn at the new price now. The line is dragged out of this map, so
      // without this it snapped back to the old one until the venue answered.
      return applyAmend(prev, v, id, change)
    })

    try {
      const r = await orderApi.amendOrder(id, v, symbol, change)
      dismiss(pending)
      const o = r?.order
      // The venue's own numbers over the ones drawn above: an amendment is
      // rounded to the tick and the step on the way in, so the price that came
      // back is the price that is resting.
      if (o) {
        setOrders((prev) => applyOrder(prev, v, {
          ...o, venue: v, symbol: o.symbol || symbol,
        }))
      }
      // An entry let go of on the other side of the market comes back as the
      // other kind, a stop buy dragged under the price as a limit, and that is
      // the news: the line looks the same, and what it will do does not.
      const switched = o?.type && wasKind && o.type !== wasKind
      const level = o?.type === 'stop' ? o.trigger_price : o?.price
      announceOnce(`amend:${o?.venue_order_id || id}:${o?.qty || ''}:${level || ''}`, {
        kind: 'ok',
        title: switched ? (o.type === 'stop' ? 'Now a Stop Order' : 'Now a Limit Order') : 'Order Amended',
        // What it is now, rather than what changed: the row and the chart both
        // redraw from this, and "now 0.05 at 77,000" is checkable against them.
        detail: o
          ? `${symbol} ${o.qty ? `${o.qty}` : ''}${level ? `${o.type === 'stop' ? ' triggers at' : ' at'} ${level}` : ''}`.trim()
          : symbol || '',
      })
      return o
    } catch (e) {
      dismiss(pending)
      // Nothing moved at the exchange, so nothing should look as though it did.
      if (before) setOrders((prev) => (key in prev ? { ...prev, [key]: before } : prev))
      toast({ kind: 'error', title: 'Could Not Amend', detail: String(e.message || e) })
      throw e
    } finally {
      // Released either way, including the refusal. An amendment that was
      // refused after the old order came off the book says so in its own
      // sentence, naming the market and that nothing is resting on it, which is
      // the news the withdrawal frame would carry less clearly.
      answered()
    }
  }, [toast, dismiss, announceOnce, hushEntry, setOrders, ordersRef])

  const closePosition = useCallback(
async (v, symbol, how = 'market', share = 1) => {
    const limit = how === 'limit'
    const part = share > 0 && share < 1 ? `${Math.round(share * 100)}% of ` : ''
    const pending = toast({
      kind: 'working',
      title: limit ? 'Resting a Close on the Book' : 'Closing at Market',
      detail: `${part}${shownSymbol(symbol)}`,
    })
    try {
      // Where a limit close rests is the server's to decide, from the live
      // price on the feed. A price picked in the browser is a price that has
      // been sitting in a tab, and the whole point of "close here" is here.
      await orderApi.closePosition(v, symbol, { type: how, fraction: share })
      dismiss(pending)
    } catch (e) {
      dismiss(pending)
      noteRefused(e?.body?.coid)
      toast({ kind: 'error', title: 'Could Not Close', detail: String(e.message || e) })
      throw e
    }
  }, [toast, dismiss])

  /**
   * Move margin into or out of one isolated position.
   *
   * `amount` is signed, positive to add and negative to take off, and it stays
   * signed all the way to the venue, which reads the sign as its own
   * add-or-reduce flag. The size of the position does not change; its liquidation price does.
   *
   * The venue's answer carries the position as it stands afterwards, so the row
   * shows the new margin and the new liquidation at once rather than the old
   * pair until a frame arrives. Applied here rather than waited for: the
   * transfer is exactly the event the private stream is slowest about, because
   * nothing traded.
   *
   * The refusal is thrown as well as toasted. The dialog that asked keeps it on
   * screen, next to the box the figure was typed into, and this is the one call
   * in the terminal that must never be retried by anything: the exchange takes a
   * transfer rather than a balance.
   */
  const adjustMargin = useCallback(async (v, symbol, amount) => {
    const off = amount < 0
    const pending = toast({
      kind: 'working',
      title: off ? 'Taking Margin Off' : 'Adding Margin',
      detail: shownSymbol(symbol),
    })
    try {
      const r = await orderApi.adjustMargin(v, symbol, amount)
      dismiss(pending)
      if (r?.position) setPositions((p) => applyPosition(p, v, r.position))
      toast({
        kind: 'ok',
        title: off ? 'Margin Taken Off' : 'Margin Added',
        detail: `${shownSymbol(symbol)} ${off ? '-' : '+'}${Math.abs(amount)}`,
      })
    } catch (e) {
      dismiss(pending)
      toast({ kind: 'error', title: 'Could Not Move Margin', detail: String(e.message || e) })
      throw e
    }
  }, [toast, dismiss, setPositions])

  /**
   * Move the target and the stop on an open position.
   *
   * This is what dragging a level on the chart does. It reaches the exchange or
   * it fails loudly, there is no third outcome where the line moves and
   * nothing else does, which is what the same gesture used to mean.
   *
   * Both levels travel on every call, and zero means "no level of this kind".
   * The alternative, send only what changed, makes removing one
   * indistinguishable from not mentioning it.
   */
  // TP and SL changes, one at a time per market and only the latest held. See
  // latestOnly, and moveLevels below.
  const levelRuns = useRef(null)
  if (!levelRuns.current) levelRuns.current = latestOnly()
  // The burst of changes each market is in the middle of: what it held before
  // the first, and what quiets its legs until the last is answered.
  const bursts = useRef(new Map())

  /**
   * Send one TP and SL change for a market, and tell it in one toast.
   *
   * Every drag used to be its own request and its own pair of toasts. Three in
   * a second sent three overlapping requests, which the venue refused for the
   * later ones, and stacked a working toast and an answer for each. Now the
   * requests take turns, the latest replaces any still waiting, and one toast
   * per market says it is working and then says what happened, in place.
   *
   * `was` is what the market held before this change, `send(levels)` makes the
   * request, `apply(r, levels)` takes its answer into state, and `said(levels)`
   * is the success toast's detail.
   */
  const moveLevels = useCallback((v, symbol, levels, was, send, apply, said) => {
    const key = `${v}:${symbol}`
    const toastKey = `levels:${key}`
    let burst = bursts.current.get(key)
    if (!burst) {
      burst = { was, answered: hushLegs(v, symbol) }
      bursts.current.set(key, burst)
    }
    const going = levelsSaid(levels.tp, levels.sl)
    toast({
      key: toastKey, kind: 'working', title: 'Sending to the Exchange',
      detail: going.length ? `${shownSymbol(symbol)} · ${going.join(' · ')}` : shownSymbol(symbol),
    })

    // Told once, by whichever caller is answered first. Every caller in the
    // burst is answered together, with how the last request went.
    const finish = () => {
      if (bursts.current.get(key) !== burst) return false
      bursts.current.delete(key)
      burst.answered()
      return true
    }

    return levelRuns.current.run(key, async () => {
      const r = await send(levels)
      apply(r, levels)
      return { r, levels }
    }).then(({ r, levels: last }) => {
      if (finish()) {
        // A leg the venue refused comes back as a rejected order rather than as
        // a failed call, because the other leg may well have landed. Saying
        // which is the difference between "your stop is on" and "one of them is".
        const bad = (r?.protection || []).filter((o) => o.status === 'rejected')
        toast(bad.length
          ? {
            key: toastKey, kind: 'error', title: 'A Level Was Refused',
            detail: bad.map((o) => `${o.purpose}: ${o.reject_reason || 'rejected'}`).join(' · '),
          }
          : { key: toastKey, kind: 'ok', title: levelsChangeTitle(burst.was, last), detail: said(last) })
      }
      return r
    }, (e) => {
      if (finish()) {
        toast({ key: toastKey, kind: 'error', title: 'Could Not Move That Level', detail: String(e.message || e) })
      }
      throw e
    })
  }, [toast, hushLegs])

  const protect = useCallback((v, symbol, { tp = 0, sl = 0 } = {}) => moveLevels(
    v, symbol, { tp, sl },
    protectionFor(ordersRef.current, v, symbol),
    (levels) => orderApi.protectPosition(v, symbol, levels),
    // Take the answer straight into state rather than waiting for the private
    // stream to say the same thing. The two agree, these orders came back
    // from the venue, and the difference is whether the level on the chart
    // goes solid now or a round trip later. A level that stays dashed after
    // the exchange has accepted it is the wrong kind of honest.
    // Only the levels that changed: Protect withdraws and places those and
    // leaves an unmoved one at the venue, so it stays here too. See applyLevels.
    (r, levels) => setOrders((prev) => applyLevels(prev, v, symbol, levels, r?.protection)),
    (levels) => levelsSaid(levels.tp, levels.sl).join(' · ') || symbol,
  ), [moveLevels, ordersRef, setOrders])

  /**
   * Move the target and the stop on an order that has not filled.
   *
   * The same act as protect, against an order instead of a position, and it is
   * a separate call because the exchange really does treat it as a different
   * request. What comes back says which happened: legs mean the venue rested
   * them, no legs mean the entry now carries them as a plan.
   */
  const protectOrder = useCallback(async (id, v, symbol, { tp = 0, sl = 0 } = {}) => {
    if (!id) {
      notice('That order has no exchange id yet; wait for it to be acknowledged')
      return null
    }
    // What the order carried before: its own levels where the venue keeps them
    // on the entry, else the legs resting beside it.
    const held = ordersRef.current[findOrderKey(ordersRef.current, v, id)]
    const legs = protectionFor(ordersRef.current, v, symbol)
    const was = { tp: held?.tp || legs.tp, sl: held?.sl || legs.sl }
    const apply = (r) => {
      setOrders((prev) => {
        const next = { ...prev }
        // Legs this venue rested for the previous levels were withdrawn to
        // place these. Keeping them would draw two stops on one order.
        for (const [key, o] of Object.entries(next)) {
          if (o.venue === v && o.symbol === symbol
              && (o.purpose === 'tp' || o.purpose === 'sl')) {
            delete next[key]
          }
        }
        for (const o of r?.protection || []) {
          if (o.status === 'rejected') continue
          next[`${v}:${o.venue_order_id || o.coid}`] = { ...o, venue: v, symbol }
        }
        // The entry as the ledger now has it, carrying the levels where the
        // venue kept them on the order. Merged, not replaced: the stream's
        // view of size and status is fresher than this answer.
        //
        // Except the levels, which this answer is the authority on. The wire
        // leaves a zero level out, so a TP taken off came back as no TP field
        // at all, the merge kept the old one, and the chart went on drawing a
        // target the order no longer had. Found live on a DOGEUSDT limit.
        const e = r?.order
        if (e) {
          const key = `${v}:${e.venue_order_id || e.coid}`
          next[key] = { ...next[key], ...e, tp: e.tp > 0 ? e.tp : 0, sl: e.sl > 0 ? e.sl : 0 }
        }
        return next
      })
    }
    // Named for what was actually set rather than for what it was set on.
    // This said "levels on the resting order", which is this file's own
    // vocabulary read back to somebody who never asked for it: "resting" is
    // how the code tells an order that is waiting from one that has filled,
    // and nobody moving a stop is holding that distinction. Which order it was
    // belongs in the detail, where there is room to say it in words.
    const said = (levels) => {
      const parts = levelsSaid(levels.tp, levels.sl)
      return parts.length
        ? `${parts.join(' · ')} on your ${symbol} order`
        : `Nothing now waits on your ${symbol} order`
    }
    return moveLevels(v, symbol, { tp, sl }, was,
      (levels) => orderApi.protectOrder(id, v, symbol, levels), apply, said)
  }, [moveLevels, notice, ordersRef, setOrders])

  return { place, cancel, amendOrder, closePosition, adjustMargin, protect, protectOrder }
}

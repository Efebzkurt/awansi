import { describe, expect, it } from 'vitest'
import {
  addedGoing, addedToSend, aimingLost, escapeDiscards, levelAt, levelLegQuiet, levelOffers, planSendButton,
  levelsSaid, planEntry, sendingLevels, stagedLevels,
  levelsSending, levelsChangeTitle, proposeAdded, showsGear, withAdded, withoutAdded, wrongSide,
  entryCrossSaid, entryCrosses, entryMoveQuiet, resizeSaid,
} from '../src/features/ticket/levels.js'

// The chart's target and stop gestures, as the rules behind them: the gear, a
// level aimed on the cursor, the right click that sends, and Escape that throws
// away. Positions are in the shape useTicket's positionOn draws.
const long = (over = {}) => ({
  side: 'long', entry: 100, tp: 0, sl: 0, tpSet: false, slSet: false, pending: false, ...over,
})

describe('the gear', () => {
  it('sits on a position with a level still to add', () => {
    expect(showsGear(long())).toBe(true)
    expect(showsGear(long({ tp: 110, tpSet: true }))).toBe(true)
  })

  it('goes once both are held, and comes back while one waits to be sent', () => {
    const held = long({ tp: 110, sl: 95, tpSet: true, slSet: true })
    expect(showsGear(held)).toBe(false)
    expect(showsGear({ ...held, tpAdded: true })).toBe(true)
  })

  it('is never on a plan or on nothing', () => {
    expect(showsGear(long({ staged: true }))).toBe(false)
    expect(showsGear(null)).toBe(false)
  })

  it('offers each missing level, and both only while neither is there', () => {
    expect(levelOffers(long()).adds.map(([w]) => w)).toEqual(['tp', 'sl', 'both'])
    expect(levelOffers(long({ sl: 95, slSet: true })).adds.map(([w]) => w)).toEqual(['tp'])
  })

  it('offers to send what was added, and both only when both were', () => {
    const one = long({ tp: 110, tpAdded: true })
    expect(levelOffers(one).sends.map(([w]) => w)).toEqual(['tp'])
    const two = long({ tp: 110, sl: 95, tpAdded: true, slAdded: true })
    expect(levelOffers(two).sends.map(([, label]) => label)).toEqual(['Send TP', 'Send SL', 'Send TP/SL'])
    expect(levelOffers(two).adds).toEqual([])
  })

  it('offers nothing on a plan', () => {
    expect(levelOffers(long({ staged: true }))).toEqual({ adds: [], sends: [] })
  })
})

describe('a level aimed on the cursor', () => {
  it('is let go of when there is nothing left to aim at', () => {
    const aiming = { which: 'tp' }
    expect(aimingLost(aiming, long())).toBe(false)
    expect(aimingLost(aiming, null)).toBe(true)
    expect(aimingLost(aiming, long({ staged: true }))).toBe(true)
    // The venue came to hold a target some other way.
    expect(aimingLost(aiming, long({ tp: 110, tpSet: true }))).toBe(true)
    // A held stop says nothing about a target being aimed.
    expect(aimingLost(aiming, long({ sl: 95, slSet: true }))).toBe(false)
    expect(aimingLost(null, null)).toBe(false)
  })

  it('is refused on the wrong side of the market on a position', () => {
    // A long that has run: the market is at 120.
    expect(wrongSide(long(), 'sl', 110, 120)).toBe('')
    expect(wrongSide(long(), 'sl', 125, 120)).toBe('A stop on a long goes below the market price')
    expect(wrongSide(long(), 'tp', 115, 120)).toBe('A target on a long goes above the market price')
    const short = long({ side: 'short' })
    expect(wrongSide(short, 'tp', 90, 95)).toBe('')
    expect(wrongSide(short, 'sl', 90, 95)).toBe('A stop on a short goes above the market price')
  })

  it('is measured from the price an order waits at, whatever the mark', () => {
    const order = long({ pending: true })
    expect(wrongSide(order, 'tp', 105, 120)).toBe('')
    expect(wrongSide(order, 'tp', 95, 80)).toBe('A target on a long goes above the order price')
  })

  // A level exactly on the price makes the risk zero, and every R measured
  // from it a division by zero. The release refuses it like any wrong side.
  it('counts a level on the price itself as the wrong side', () => {
    const order = long({ pending: true })
    expect(wrongSide(order, 'sl', order.entry)).not.toBe('')
    expect(wrongSide(order, 'tp', order.entry)).not.toBe('')
  })

  it('falls back to the entry where there is no mark', () => {
    expect(wrongSide(long(), 'tp', 95)).toBe('A target on a long goes above the market price')
    expect(wrongSide(long({ entry: 0 }), 'tp', 95)).toBe('')
  })

  it('sends that level at the price and the other as the venue holds it', () => {
    const held = long({ tp: 0, sl: 95, slSet: true })
    expect(levelAt(held, 'tp', 112)).toEqual({ tp: 112, sl: 95 })
    // An added stop nobody sent does not go with it.
    const added = long({ sl: 95, slAdded: true })
    expect(levelAt(added, 'tp', 112)).toEqual({ tp: 112, sl: 0 })
  })
})

describe('the right click on added levels', () => {
  it('sends whatever is waiting, and opens the menu when nothing is', () => {
    expect(addedToSend(long({ tp: 110, tpAdded: true }))).toBe('tp')
    expect(addedToSend(long({ sl: 95, slAdded: true }))).toBe('sl')
    expect(addedToSend(long({ tp: 110, sl: 95, tpAdded: true, slAdded: true }))).toBe('both')
    expect(addedToSend(long())).toBe('')
    expect(addedToSend(long({ tpAdded: true, staged: true }))).toBe('')
  })

  it('sends only what was added, with what the venue holds kept', () => {
    const pos = long({ tp: 110, tpAdded: true, sl: 95, slSet: true })
    const going = addedGoing(pos, 'both')
    expect(going).toEqual(['tp'])
    expect(levelsSending(pos, going)).toEqual({ tp: 110, sl: 95 })
  })

  it('does not send an added stop when only the target was asked for', () => {
    const pos = long({ tp: 110, sl: 95, tpAdded: true, slAdded: true })
    expect(levelsSending(pos, addedGoing(pos, 'tp'))).toEqual({ tp: 110, sl: 0 })
  })
})

describe('Escape on added levels', () => {
  it('throws them away when nothing else owns the key', () => {
    expect(escapeDiscards(long({ tp: 110, tpAdded: true }))).toBe(true)
    expect(escapeDiscards(long())).toBe(false)
  })

  it('waits while a menu, a drag, a retype, a resize question or an aim has the key', () => {
    const pos = long({ tp: 110, tpAdded: true })
    for (const busy of ['menu', 'gearMenu', 'levelDrag', 'entryDrag', 'sizing', 'resize', 'aiming']) {
      expect(escapeDiscards(pos, { [busy]: busy === 'aiming' ? { which: 'sl' } : true })).toBe(false)
    }
    expect(escapeDiscards(pos, { menu: null, levelDrag: false })).toBe(true)
  })

  it('leaves nothing behind once both are gone', () => {
    const cur = { side: 'long', orderID: '', tp: 110, sl: 95 }
    expect(withoutAdded(cur, 'tp')).toEqual({ ...cur, tp: 0 })
    expect(withoutAdded(withoutAdded(cur, 'tp'), 'sl')).toBe(null)
    expect(withoutAdded(cur, 'both')).toBe(null)
    expect(withoutAdded(null, 'tp')).toBe(null)
  })
})

describe('adding levels', () => {
  // A proposal a fixed 10 either side, so which basis was used is readable.
  const propose = (basis) => ({ tp: basis + 10, sl: basis - 10 })

  it('proposes a long target off the higher of entry and mark, and its stop off the lower', () => {
    expect(proposeAdded('long', 100, 120, propose)).toEqual({ tp: 130, sl: 90 })
    expect(proposeAdded('long', 100, 90, propose)).toEqual({ tp: 110, sl: 80 })
  })

  it('does the opposite on a short', () => {
    const shortPropose = (basis) => ({ tp: basis - 10, sl: basis + 10 })
    expect(proposeAdded('short', 100, 80, shortPropose)).toEqual({ tp: 70, sl: 110 })
  })

  it('proposes around the entry on an order, which has no mark', () => {
    expect(proposeAdded('long', 100, 0, propose)).toEqual({ tp: 110, sl: 90 })
  })

  it('adds only what the venue does not hold and nothing already added', () => {
    const pos = long({ sl: 95, slSet: true, orderID: '' })
    const next = withAdded(undefined, pos, 'both', { tp: 110, sl: 90 })
    expect(next).toEqual({ side: 'long', orderID: '', tp: 110, sl: 0 })
    // Adding again keeps the target where it was dragged to.
    expect(withAdded({ ...next, tp: 115 }, pos, 'tp', { tp: 110, sl: 90 }).tp).toBe(115)
  })

  it('starts over for a different side or a different order', () => {
    const was = { side: 'short', orderID: '', tp: 90, sl: 0 }
    expect(withAdded(was, long(), 'tp', { tp: 110, sl: 90 })).toEqual({ side: 'long', orderID: '', tp: 110, sl: 0 })
    const other = { side: 'long', orderID: 'A', tp: 111, sl: 0 }
    expect(withAdded(other, long({ pending: true, orderID: 'B' }), 'tp', { tp: 110, sl: 90 }).tp).toBe(110)
  })
})

// The toast after a TP and SL are sent names what changed. Both levels travel on
// every request, so taking the TP off a position with no SL sent nothing for
// either, and the toast said TP and SL Removed.
describe('the title after sending a TP and SL', () => {
  it('names only the level that was removed', () => {
    expect(levelsChangeTitle({ tp: 0.08078, sl: 0 }, { tp: 0, sl: 0 })).toBe('TP Removed')
    expect(levelsChangeTitle({ tp: 0.081, sl: 0.079 }, { tp: 0.081, sl: 0 })).toBe('SL Removed')
  })

  it('says both when both went the same way', () => {
    expect(levelsChangeTitle({ tp: 0.081, sl: 0.079 }, { tp: 0, sl: 0 })).toBe('TP and SL Removed')
    expect(levelsChangeTitle({ tp: 0, sl: 0 }, { tp: 0.081, sl: 0.079 })).toBe('TP and SL Set')
  })

  it('tells setting, moving and removing apart', () => {
    expect(levelsChangeTitle({ tp: 0, sl: 0.079 }, { tp: 0.081, sl: 0.079 })).toBe('TP Set')
    expect(levelsChangeTitle({ tp: 0.081, sl: 0.079 }, { tp: 0.081, sl: 0.078 })).toBe('SL Moved')
    expect(levelsChangeTitle({ tp: 0.081, sl: 0.079 }, { tp: 0.082, sl: 0 })).toBe('TP Moved, SL Removed')
  })

  it('says nothing changed rather than claiming a change', () => {
    expect(levelsChangeTitle({ tp: 0.081, sl: 0 }, { tp: 0.081, sl: 0 })).toBe('TP and SL Unchanged')
    // With nothing known about before, what is set is named from the request.
    expect(levelsChangeTitle(undefined, { tp: 0.081, sl: 0 })).toBe('TP Set')
  })
})

// One TP or SL change, one toast: the legs it places and withdraws come back
// down the stream without toasts of their own while the change is out, and for
// a moment after its answer.
describe('levelLegQuiet', () => {
  const tp = { purpose: 'tp', symbol: 'DOGEUSDT' }
  const sl = { purpose: 'sl', symbol: 'DOGEUSDT' }
  const quiet = (q) => new Map([['hyperliquid:DOGEUSDT', q]])

  it('quiets a leg on a market with a change out', () => {
    expect(levelLegQuiet(quiet({ out: 1, until: 0 }), 'hyperliquid', tp, 5_000)).toBe(true)
    expect(levelLegQuiet(quiet({ out: 1, until: 0 }), 'hyperliquid', sl, 5_000)).toBe(true)
  })

  it('stays quiet until the moment after the answer ends', () => {
    const answered = quiet({ out: 0, until: 6_000 })
    expect(levelLegQuiet(answered, 'hyperliquid', tp, 5_999)).toBe(true)
    expect(levelLegQuiet(answered, 'hyperliquid', tp, 6_000)).toBe(false)
  })

  it('still announces an entry, another market, another venue, or nothing out', () => {
    const out = quiet({ out: 1, until: 0 })
    expect(levelLegQuiet(out, 'hyperliquid', { purpose: 'entry', symbol: 'DOGEUSDT' }, 5_000)).toBe(false)
    expect(levelLegQuiet(out, 'hyperliquid', { purpose: 'tp', symbol: 'BTCUSDT' }, 5_000)).toBe(false)
    expect(levelLegQuiet(out, 'other', tp, 5_000)).toBe(false)
    expect(levelLegQuiet(new Map(), 'hyperliquid', tp, 5_000)).toBe(false)
    expect(levelLegQuiet(null, 'hyperliquid', tp, 5_000)).toBe(false)
  })

  // Hyperliquid's report of an order ending says nothing about triggers, so
  // the stop withdrawn by a drag arrives as a plain order. Judged on that
  // alone it was announced as Order Cancelled beside the drag's own toast.
  it('knows a thin cancel for a stop by the copy this tab holds', () => {
    const out = quiet({ out: 1, until: 0 })
    const thin = { purpose: 'entry', symbol: 'DOGEUSDT', status: 'canceled' }
    expect(levelLegQuiet(out, 'hyperliquid', thin, 5_000, { purpose: 'sl' })).toBe(true)
    expect(levelLegQuiet(out, 'hyperliquid', thin, 5_000, { purpose: 'entry' })).toBe(false)
    expect(levelLegQuiet(out, 'hyperliquid', thin, 5_000, null)).toBe(false)
  })
})

// A staged limit plan is sent by right click, whichever side it took and
// however it was staged: armed with L, or from the right-click menu, which arms
// nothing.
describe('planSendButton', () => {
  it('is the right button for a limit plan on either side', () => {
    expect(planSendButton(long({ staged: true }))).toBe('right')
    expect(planSendButton(long({ staged: true, side: 'short' }))).toBe('right')
  })

  it('is neither for a market plan, which the keyboard sends', () => {
    expect(planSendButton(long({ staged: true, kind: 'market' }))).toBe('')
  })

  it('is neither without a plan', () => {
    expect(planSendButton(long())).toBe('')
    expect(planSendButton(null)).toBe('')
  })
})

// A plan goes out with the levels it shows. Found live: a limit staged with its
// target and stop removed went out with both put back.
describe('sendingLevels', () => {
  const fallback = { tp: 110, sl: 90 }

  it('sends a plan exactly, a removed level included', () => {
    expect(sendingLevels({ tp: 0, sl: 0 }, null, fallback)).toEqual({ tp: 0, sl: 0 })
    expect(sendingLevels({ tp: 112, sl: 0 }, null, fallback)).toEqual({ tp: 112, sl: 0 })
  })

  it('falls back past a draft only without a plan', () => {
    expect(sendingLevels(null, { tp: 115, sl: 0 }, fallback)).toEqual({ tp: 115, sl: 90 })
    expect(sendingLevels(null, null, fallback)).toEqual(fallback)
  })
})

// An add replaces the position's levels at the venue, so it starts from them.
describe('stagedLevels', () => {
  const propose = () => ({ tp: 110, sl: 90 })

  it('stages a close with none', () => {
    expect(stagedLevels({ exit: true, held: { tp: 120, sl: 80 }, propose })).toEqual({ tp: 0, sl: 0 })
  })

  it('stages an add with what protects the position', () => {
    expect(stagedLevels({ held: { tp: 120, sl: 80 }, propose })).toEqual({ tp: 120, sl: 80 })
    expect(stagedLevels({ held: { tp: 0, sl: 80 }, propose })).toEqual({ tp: 0, sl: 80 })
  })

  it('proposes where nothing is held', () => {
    expect(stagedLevels({ held: { tp: 0, sl: 0 }, propose })).toEqual({ tp: 110, sl: 90 })
    expect(stagedLevels({ held: null, propose })).toEqual({ tp: 110, sl: 90 })
    expect(stagedLevels({})).toEqual({ tp: 0, sl: 0 })
  })
})

// Found live: a proposed stop printed as "SL 0.07976000000000001".
describe('levelsSaid', () => {
  it('says each held level without float noise', () => {
    expect(levelsSaid(0, 0.07976000000000001)).toEqual(['SL 0.07976'])
    expect(levelsSaid(76905.1, 75000)).toEqual(['TP 76905.1', 'SL 75000'])
    expect(levelsSaid(0, 0)).toEqual([])
  })
})

// A market order fills at whatever the market is when it goes, so its plan is
// drawn at the live price until it is sent. Asked for after a live DOGEUSDT
// long filled at 0.08125 while its plan line still sat at 0.08118.
describe('planEntry', () => {
  it('draws a market plan at the live price', () => {
    expect(planEntry({ mode: 'market', entry: 0.08118 }, 0.08125)).toBe(0.08125)
  })

  it('keeps a limit plan at the price it was placed at', () => {
    expect(planEntry({ mode: 'limit', entry: 0.08 }, 0.08125)).toBe(0.08)
  })

  it('keeps a market plan where it was while there is no live price', () => {
    expect(planEntry({ mode: 'market', entry: 0.08118 }, undefined)).toBe(0.08118)
    expect(planEntry({ mode: 'market', entry: 0.08118 }, 0)).toBe(0.08118)
  })

  it('has no entry without a plan', () => {
    expect(planEntry(null, 0.08125)).toBe(0)
  })
})

// The cross on the entry line. It cancels either way, but what it cancels is
// not the same thing: a resting order is at the venue and comes off the book, a
// staged plan is lines in this browser and no exchange has ever heard of it.
// The one sentence said both, so putting a plan down read as recalling an order.
describe('the cross on the entry line', () => {
  it('says nothing on a position that has filled', () => {
    expect(entryCrossSaid(null)).toBe(null)
    expect(entryCrossSaid(long({ entry: 100 }))).toBe(null)
  })

  it('cancels at the exchange on an order the venue is holding', () => {
    const said = entryCrossSaid(long({ pending: true }))
    expect(said.label).toBe('Cancel this order')
    expect(said.tip).toBe('Cancel this order at the exchange. Nothing traded')
  })

  it('does not mention the exchange on a plan that was never sent there', () => {
    const said = entryCrossSaid(long({ pending: true, staged: true }))
    expect(said.label).toBe('Cancel this order')
    expect(said.tip).toBe('Cancel this order. It has not been sent to the exchange')
  })
})

// What the resize question says. Retyping a stop's worth does not move the
// stop: the line stays and the size underneath it changes, which is the part
// nobody expects, so the box has to say it in words rather than leave it to be
// inferred from two numbers and an arrow. It also has to say whether anything
// leaves the browser, because on a resting order this amends an order at the
// exchange and on a plan it amends nothing at all.
describe('the resize question', () => {
  const ask = (over = {}) => ({
    zone: 'sl', money: 35.5, level: 76900, entry: 78000,
    fromQty: 0.5, toQty: 1, quoteAsset: 'USDT', staged: false, ...over,
  })

  it('says the stop stays put and the size is what moves', () => {
    expect(resizeSaid(ask(), 1).happens).toBe(
      'The SL stays at 76,900.0. The order will resize so a fill on SL loses 35.50 USDT.')
  })

  it('says a target gains rather than loses', () => {
    expect(resizeSaid(ask({ zone: 'tp', level: 82100 }), 1).happens).toBe(
      'The TP stays at 82,100.0. The order will resize so a fill on TP gains 35.50 USDT.')
  })

  it('says the entry is the order own worth, set outright', () => {
    expect(resizeSaid(ask({ zone: 'entry', money: 100 }), 1).happens).toBe(
      'The order will resize to be worth 100.00 USDT. Its entry stays at 78,000.0.')
  })

  it('says an order at the venue is amended there, and that nothing traded', () => {
    expect(resizeSaid(ask()).sends).toBe(
      'This amends the order at the exchange. Nothing has traded.')
  })

  it('says a plan sends nothing, because it was never sent', () => {
    expect(resizeSaid(ask({ staged: true })).sends).toBe(
      'Nothing is sent. This order is not at the exchange yet.')
  })

  it('names on the button which way the size goes', () => {
    expect(resizeSaid(ask()).action).toBe('Increase the Order')
    expect(resizeSaid(ask({ fromQty: 1, toQty: 0.5 })).action).toBe('Reduce the Order')
  })
})

// Moving a stop entry on a venue that will not amend one takes it off the book
// and puts another on, so the stream carries a withdrawal and an
// acknowledgement for what the reader experienced as dragging a line. One
// gesture said "Amending Order", "Order Cancelled", "Order Accepted" and
// "Order Amended", and the loudest of the four is the one that is not true.
describe('entryMoveQuiet', () => {
  const out = new Map([['hyperliquid:BTCUSDT', { out: 1, until: 0 }]])
  const after = new Map([['hyperliquid:BTCUSDT', { out: 0, until: 5_000 }]])
  const entry = { symbol: 'BTCUSDT', purpose: 'entry' }

  it('quiets an entry on the market whose amendment is out', () => {
    expect(entryMoveQuiet(out, 'hyperliquid', entry, 1_000)).toBe(true)
  })

  // The answer lands before the frames it caused, so the quiet outlives it by a
  // moment.
  it('stays quiet for a moment after the answer, and speaks again later', () => {
    expect(entryMoveQuiet(after, 'hyperliquid', entry, 1_000)).toBe(true)
    expect(entryMoveQuiet(after, 'hyperliquid', entry, 9_000)).toBe(false)
  })

  // An order with no purpose on it is an entry until it says otherwise, which
  // is what the rest of this codebase reads a bare order as.
  it('treats an order that names no purpose as an entry', () => {
    expect(entryMoveQuiet(out, 'hyperliquid', { symbol: 'BTCUSDT' }, 1_000)).toBe(true)
  })

  // Everything else still announces itself: the legs have their own quiet, and
  // another market, another venue or an order placed from the venue's own app
  // is news.
  it('leaves legs, other markets and other venues alone', () => {
    expect(entryMoveQuiet(out, 'hyperliquid', { symbol: 'BTCUSDT', purpose: 'sl' }, 1_000)).toBe(false)
    expect(entryMoveQuiet(out, 'hyperliquid', { symbol: 'ETHUSDT', purpose: 'entry' }, 1_000)).toBe(false)
    expect(entryMoveQuiet(out, 'other', entry, 1_000)).toBe(false)
    expect(entryMoveQuiet(new Map(), 'hyperliquid', entry, 1_000)).toBe(false)
  })
})

// The entry carried past one of its own levels. A long plan with its stop at
// 95 and its target at 110 was dragged down to 90: the stop was then above the
// order, and dragging the stop again hid it under the entry.
describe('entryCrosses', () => {
  const long = { side: 'long', entry: 100, tp: 110, sl: 95, pending: true, staged: true }
  const short = { side: 'short', entry: 100, tp: 90, sl: 105, pending: true, staged: true }

  it('lets the entry move anywhere between its stop and its target', () => {
    expect(entryCrosses(long, 96)).toBe('')
    expect(entryCrosses(long, 109)).toBe('')
    expect(entryCrosses(short, 91)).toBe('')
    expect(entryCrosses(short, 104)).toBe('')
  })

  it("refuses a long's entry below its stop or above its target", () => {
    expect(entryCrosses(long, 90)).toBe('An order price on a long goes above its stop')
    expect(entryCrosses(long, 120)).toBe('An order price on a long goes below its target')
  })

  it("refuses a short's entry above its stop or below its target", () => {
    expect(entryCrosses(short, 110)).toBe('An order price on a short goes below its stop')
    expect(entryCrosses(short, 80)).toBe('An order price on a short goes above its target')
  })

  // Exactly on a level is a stop with no risk, or a target with no reward.
  it('refuses an entry sitting on a level', () => {
    expect(entryCrosses(long, 95)).not.toBe('')
    expect(entryCrosses(short, 90)).not.toBe('')
  })

  it('has nothing to cross where a level is not there', () => {
    expect(entryCrosses({ ...long, sl: 0 }, 50)).toBe('')
    expect(entryCrosses({ ...short, tp: 0 }, 50)).toBe('')
    expect(entryCrosses(null, 50)).toBe('')
  })

  // A resting order with a mark far away is still measured from its own entry:
  // nothing has filled, so the market is not what the levels are against.
  it('measures from the new entry, never from a mark', () => {
    const resting = { ...long, staged: false, mark: 200 }
    expect(entryCrosses(resting, 96)).toBe('')
    expect(entryCrosses(resting, 90)).not.toBe('')
  })
})

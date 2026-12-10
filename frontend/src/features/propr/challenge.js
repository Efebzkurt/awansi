// The challenge's figures, worked out from what /api/propr/challenge answers.
// Apart from the component so the arithmetic is tested on its own.

import { fmt } from '../../shared/lib/format.js'

/**
 * Room is what is left before a floor, what of the limit is already lost
 * (0 until equity drops under where the limit is counted from), the share of
 * the limit used, and pnl, how far equity stands from where the limit is
 * counted from: a gain there widens the room, as the floor does not move.
 */
function room(equity, floor, limit) {
  const left = equity - floor
  const lost = Math.max(0, limit - left)
  const used = limit > 0 ? Math.min(1, lost / limit) : 0
  return { left, lost, used, limit, pnl: left - limit }
}

/**
 * Each rule as a figure the bar draws:
 *  - target: how far equity has come towards the profit target, 0 to 1
 *  - drawdown, daily: what is left before each floor, and the share used
 *  - warn: under a quarter of either limit left
 */
export function challengeFigures(c) {
  if (!c) return null
  const targetGain = c.target_equity - c.initial
  const drawdown = room(c.equity, c.drawdown_floor, c.initial * c.max_drawdown_pct / 100)
  // The daily limit is a share of the day's start, as the daemon's floor is,
  // which is how Propr's rulebook sets it.
  const daily = room(c.equity, c.daily_floor, (c.day_start || c.initial) * c.max_daily_loss_pct / 100)
  const progress = targetGain > 0 ? Math.max(0, Math.min(1, (c.equity - c.initial) / targetGain)) : 0
  return {
    label: c.label,
    equity: c.equity,
    balance: c.balance,
    floors: { daily: c.daily_floor, drawdown: c.drawdown_floor },
    pnl: c.equity - c.initial,
    target: { gain: targetGain, progress, left: c.target_equity - c.equity },
    drawdown,
    daily,
    warn: drawdown.used >= 0.75 || daily.used >= 0.75,
    breached: drawdown.left <= 0 || daily.left <= 0,
  }
}

/**
 * How much a trade may lose, counted from its entry, before the challenge
 * fails, and which rule fails it: the nearer of today's loss limit and the
 * max drawdown. Null with no challenge, or once a floor is already passed.
 *
 * From the balance rather than the equity, so it can be set against what a
 * stop says it costs, which is also counted from the entry: a position
 * already 20 down has that 20 in the equity and in its stop's figure both,
 * and counting it twice would put the limit 20 too near. Every other open
 * position is taken as standing where it is.
 */
export function lossRoom(figures) {
  if (!figures || !(figures.balance > 0)) return null
  const rules = [
    { name: 'daily limit', floor: figures.floors?.daily },
    { name: 'max loss', floor: figures.floors?.drawdown },
  ].filter((r) => r.floor > 0)
  if (!rules.length) return null
  const nearest = rules.reduce((a, b) => (b.floor > a.floor ? b : a))
  const room = figures.balance - nearest.floor
  return room > 0 ? { room, name: nearest.name } : null
}

/**
 * The price a trade of `qty` from `entry` reaches the room at, or 0 with no
 * size: under the entry for a long, over it for a short.
 */
export function limitPrice(room, side, entry, qty) {
  if (!room || !(qty > 0) || !(entry > 0)) return 0
  const at = side === 'long' ? entry - room.room / qty : entry + room.room / qty
  return at > 0 ? at : 0
}

/**
 * A stop the challenge fails before: what it loses from the entry is more
 * than the room left. Null when the stop comes first, or there is nothing to
 * judge. `at` is where the challenge fails instead.
 */
export function stopPastLimit(room, p) {
  if (!room || !p || !(p.sl > 0) || !(p.entry > 0) || !(p.qty > 0)) return null
  const dir = p.side === 'long' ? 1 : -1
  const loss = (p.entry - p.sl) * dir * p.qty
  if (!(loss > room.room)) return null
  return { loss, left: room.room, at: limitPrice(room, p.side, p.entry, p.qty), name: room.name }
}

/** The pop-up for one, as the account's toast takes it. */
//
// A note, not an error: the stop is set where it was put, and nothing was
// refused. Drawn in red it read as a stop that would not move past the limit.
export function stopPastLimitToast(symbol, past, dp = 2) {
  const rule = past.name === 'daily limit' ? "today's loss limit" : 'the max drawdown'
  return {
    key: `stop-past-limit:${symbol}`,
    kind: 'note',
    title: past.name === 'daily limit' ? 'Daily Limit Before Your Stop' : 'Max Loss Before Your Stop',
    detail: `Your stop is set. It would lose ${fmt(past.loss)} USDC and ${fmt(past.left)} USDC is left of ${rule}, `
      + `so the challenge fails first, at ${fmt(past.at, dp)}.`,
  }
}

/**
 * A loss room written as the loss it is, with a minus: 150 left to lose is
 * -150.00. Nothing left is 0.00, never -0.00 or a plus once a floor is passed.
 */
export function asLoss(x) {
  const s = fmt(Math.max(0, Number(x) || 0))
  return s === fmt(0) ? s : `-${s}`
}

/**
 * A result with its sign: +40.00 up, -12.50 down, and a plain 0.00 between.
 */
export function asSigned(x) {
  const n = Number(x) || 0
  const s = fmt(Math.abs(n))
  if (s === fmt(0)) return s
  return n > 0 ? `+${s}` : `-${s}`
}

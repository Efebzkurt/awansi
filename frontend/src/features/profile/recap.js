// The arithmetic behind the recap's trading figures, kept apart from the
// drawing so it can be checked on its own. Every figure here is read from the
// positions closed in the period, the same rows the position history lists.

/** A number from a row's string field, or null when it is not one. */
function num(s) {
  if (s == null || s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/**
 * How big a position was: the most it held, at the price it was entered, in
 * the quote currency. The peak rather than what was closed, because a
 * position scaled out of in parts was as large as its peak the whole time it
 * carried that risk.
 */
export function positionSize(p) {
  const q = num(p.max_qty) ?? num(p.closed_qty)
  const px = num(p.entry_price)
  if (q == null || px == null) return null
  return Math.abs(q * px)
}

/** The four sizes of position, smallest first, by name. */
export const TIERS = ['Small', 'Medium', 'Large', 'Largest']

/**
 * Where this account's positions split into four sizes, from its own trading:
 * the largest size in each of the first three quarters of its positions,
 * sorted by size. Somebody trading $500 and somebody trading $50,000 each get
 * four tiers that split their own trading into even parts.
 *
 * Returns three cuts, smallest first; a size falls in the first tier whose
 * cut it does not pass, and past the last cut in the fourth. Positions of one
 * size stay in one tier, so a tier can come out empty when many are alike,
 * and a period of fewer than four positions fills fewer than four tiers.
 */
export function sizeCuts(sizes) {
  const sorted = sizes.filter((s) => s > 0).sort((a, b) => a - b)
  if (sorted.length === 0) return []
  return [1, 2, 3].map((k) => sorted[Math.ceil((sorted.length * k) / 4) - 1])
}

/** Which tier a size falls in, from 0 for the smallest to 3. */
export function tierOf(size, cuts) {
  const i = cuts.findIndex((c) => size <= c)
  return i < 0 ? cuts.length : i
}

/**
 * A size as a tier's range writes it: $11.26, $500, $2.5K, $13.5K, $1.2M.
 * Under a thousand to the cent: positions that small often differ by cents
 * alone, and three tiers each written "$11.3" said nothing.
 */
export function shortUsd(v) {
  const trim = (n) => String(Number(n.toPrecision(3)))
  if (v >= 1e6) return `$${trim(v / 1e6)}M`
  if (v >= 1e3) return `$${trim(v / 1e3)}K`
  return `$${Number(v.toFixed(2))}`
}

/** How many of the latest positions the form line shows, oldest first. */
export const FORM = 20

/** The days of the week, Monday first, as the weekday chart names them. */
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** Local midnight of the day a moment falls on. */
function dayOf(ms) {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/**
 * Wins and losses in a row, read in the order the positions closed. One that
 * came out exactly even breaks a run of either. `current` is the run the
 * period ended on: +3 for three wins in a row, -2 for two losses, 0 when the
 * last one was even or nothing closed.
 */
export function streaks(pnls) {
  let win = 0
  let loss = 0
  let longestWin = 0
  let longestLoss = 0
  for (const v of pnls) {
    win = v > 0 ? win + 1 : 0
    loss = v < 0 ? loss + 1 : 0
    longestWin = Math.max(longestWin, win)
    longestLoss = Math.max(longestLoss, loss)
  }
  return { current: win > 0 ? win : loss > 0 ? -loss : 0, longestWin, longestLoss }
}

/**
 * The largest fall of the running total from a high it had reached, starting
 * from zero, as a positive amount: losses of 30 and 20 after a gain of 100
 * are a drawdown of 50, however much is made after.
 */
export function maxDrawdown(pnls) {
  let total = 0
  let peak = 0
  let worst = 0
  for (const v of pnls) {
    total += v
    peak = Math.max(peak, total)
    worst = Math.max(worst, peak - total)
  }
  return worst
}

/** The middle of a list of numbers, between the two middle ones when even. */
function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * The positions in a period, read as a trader reads a journal.
 *
 * Win rate is the share that closed in profit after fees and funding; one
 * that came out exactly even is neither a win nor counted against. The
 * average is the realized PnL over every position; the average win and loss
 * over the winners and the losers alone. The profit factor is what the
 * winners made over what the losers cost, so above 1 made money; the win to
 * loss ratio is the average win over the average loss. The break-even win
 * rate is the one at which the average win just pays for the average loss,
 * avgLoss / (avgWin + avgLoss), so a win rate above it made money.
 *
 * Returns are on size, the peak a position held at its entry price: ROI is
 * the net over the size of every position, a win's payout what it made over
 * its own size, and the average win pays what the winners made over the size
 * they took. The biggest win, the biggest loss, the best payout and the
 * largest position name the market they were in.
 *
 * Streaks and the drawdown read the positions in the order they closed, see
 * streaks and maxDrawdown, and `form` is the latest FORM of them, oldest
 * first, as W for a win, L for a loss and E for one that came out even. Days are the local days positions closed on, and
 * the weekdays split the same by day of the week, Monday first.
 *
 * The tiers split the positions into four sizes, see sizeCuts, and give each
 * what it made, its win rate, and its return on the size traded in it: a tier
 * that made $200 on $20,000 of positions returned 1%.
 */
export function tradeStats(positions) {
  const rows = []
  for (const p of positions || []) {
    const pnl = num(p.realized_pnl)
    if (pnl == null) continue
    rows.push({ symbol: p.symbol, pnl, size: positionSize(p), at: Number(p.closed_ms) || 0 })
  }
  rows.sort((a, b) => a.at - b.at)
  const n = rows.length
  const won = rows.filter((r) => r.pnl > 0)
  const lost = rows.filter((r) => r.pnl < 0)
  const sum = rows.reduce((a, r) => a + r.pnl, 0)
  const gain = won.reduce((a, r) => a + r.pnl, 0)
  const pain = lost.reduce((a, r) => a + r.pnl, 0)
  const pick = (list, better) => list.reduce((best, r) => (best == null || better(r, best) ? r : best), null)
  const largest = pick(rows, (r, b) => (r.size ?? -1) > (b.size ?? -1))
  const bestWin = pick(rows, (r, b) => r.pnl > b.pnl)
  const worstLoss = pick(rows, (r, b) => r.pnl < b.pnl)
  const avgWin = won.length > 0 ? gain / won.length : null
  const avgLoss = lost.length > 0 ? pain / lost.length : null

  const sized = rows.filter((r) => r.size > 0)
  const sizes = sized.map((r) => r.size)
  const sizeSum = sizes.reduce((a, v) => a + v, 0)
  const wonSized = sized.filter((r) => r.pnl > 0)
  const wonSize = wonSized.reduce((a, r) => a + r.size, 0)
  const payout = (r) => (r.pnl / r.size) * 100
  const bestPayout = pick(wonSized, (r, b) => payout(r) > payout(b))

  const cuts = sizeCuts(sizes)
  const tiers = TIERS.map((name) => ({ name, from: null, to: null, count: 0, wins: 0, pnl: 0, size: 0 }))
  for (const r of sized) {
    const t = tiers[tierOf(r.size, cuts)]
    t.count += 1
    if (r.pnl > 0) t.wins += 1
    t.pnl += r.pnl
    t.size += r.size
    t.from = t.from == null ? r.size : Math.min(t.from, r.size)
    t.to = t.to == null ? r.size : Math.max(t.to, r.size)
  }
  for (const t of tiers) {
    t.roi = t.size > 0 ? (t.pnl / t.size) * 100 : null
    t.range = t.count === 0 ? null : t.from === t.to ? shortUsd(t.from) : `${shortUsd(t.from)} to ${shortUsd(t.to)}`
  }

  const byDay = new Map()
  for (const r of rows) {
    if (!r.at) continue
    const key = dayOf(r.at)
    const d = byDay.get(key) || { day: key, pnl: 0, count: 0 }
    d.pnl += r.pnl
    d.count += 1
    byDay.set(key, d)
  }
  const days = [...byDay.values()]
  const weekdays = WEEKDAYS.map((name) => ({ name, count: 0, wins: 0, pnl: 0 }))
  for (const r of rows) {
    if (!r.at) continue
    const w = weekdays[(new Date(r.at).getDay() + 6) % 7]
    w.count += 1
    if (r.pnl > 0) w.wins += 1
    w.pnl += r.pnl
  }

  return {
    count: n,
    wins: won.length,
    losses: lost.length,
    even: n - won.length - lost.length,
    winRate: won.length + lost.length > 0 ? (won.length / (won.length + lost.length)) * 100 : null,
    net: sum,
    avg: n > 0 ? sum / n : null,
    avgWin,
    avgLoss,
    profitFactor: pain < 0 ? gain / -pain : null,
    winLoss: avgWin != null && avgLoss != null ? avgWin / -avgLoss : null,
    breakEven: avgWin != null && avgLoss != null ? (-avgLoss / (avgWin - avgLoss)) * 100 : null,
    roi: sizeSum > 0 ? (sized.reduce((a, r) => a + r.pnl, 0) / sizeSum) * 100 : null,
    putIn: sizeSum > 0 ? sizeSum : null,
    gotBack: sizeSum > 0 ? sizeSum + sized.reduce((a, r) => a + r.pnl, 0) : null,
    winPays: wonSize > 0 ? (wonSized.reduce((a, r) => a + r.pnl, 0) / wonSize) * 100 : null,
    bestPayout: bestPayout ? { ...bestPayout, payout: payout(bestPayout) } : null,
    largest: largest?.size != null ? largest : null,
    bestWin: bestWin?.pnl > 0 ? bestWin : null,
    worstLoss: worstLoss?.pnl < 0 ? worstLoss : null,
    sizes: {
      average: sizes.length > 0 ? sizeSum / sizes.length : null,
      median: median(sizes),
      smallest: sizes.length > 0 ? Math.min(...sizes) : null,
    },
    ...streaks(rows.map((r) => r.pnl)),
    form: rows.slice(-FORM).map((r) => (r.pnl > 0 ? 'W' : r.pnl < 0 ? 'L' : 'E')),
    drawdown: maxDrawdown(rows.map((r) => r.pnl)),
    days: {
      count: days.length,
      green: days.filter((d) => d.pnl > 0).length,
      red: days.filter((d) => d.pnl < 0).length,
      best: days.length > 0 ? pick(days, (d, b) => d.pnl > b.pnl) : null,
      worst: days.length > 0 ? pick(days, (d, b) => d.pnl < b.pnl) : null,
      average: days.length > 0 ? days.reduce((a, d) => a + d.pnl, 0) / days.length : null,
      perDay: days.length > 0 ? days.reduce((a, d) => a + d.count, 0) / days.length : null,
      busiest: days.length > 0 ? pick(days, (d, b) => d.count > b.count) : null,
    },
    weekdays,
    tiers: sized.length > 0 ? tiers : [],
  }
}

import { useEffect, useMemo, useState } from 'react'
import { fmt } from '../../shared/lib/format.js'
import { useIsPhone } from '../../shared/lib/phone.js'
import { Icon } from '../../shared/ui/Icons.jsx'
import { useHistory } from '../account/useHistory.js'
import PeriodNav from '../../shared/ui/PeriodNav.jsx'
import { compactUsd, signedUsd, toneOf, Trend } from './amounts.jsx'
import { dailyPnl, dayRecap, monthDays, total, valueAt } from './calendar.js'
import { FORM, TIERS, tradeStats, WEEKDAYS } from './recap.js'

// A period with more rows than this is read no further. Far past what a
// person trades by hand in a year, and a bound on the pages asked for in a row.
const MAX_ROWS = 5000

/**
 * Every row of one kind in a window, on every exchange and every market: the
 * recap counts the whole period whatever the history below is filtered to, so
 * it reads its own rows and keeps asking while the server says there are more.
 */
function useWhole(kind, window) {
  const hist = useHistory(kind, { venue: 'all', fixed: window, active: !!window })
  const { next, loading, loadingMore, more, rows, error } = hist
  // Not after a failure: a page turned back keeps its cursor, and asking for
  // it again at once was a loop that spent the daemon's whole rate budget.
  useEffect(() => {
    if (window && next && !error && !loading && !loadingMore && rows.length < MAX_ROWS) more()
  }, [window, next, error, loading, loadingMore, more, rows.length])
  return hist
}

// The recap's sections, in order, and the ones open before anybody has
// folded or opened one: the answer and the money, the two read first. The
// rest wait folded under their names, so the section is short until somebody
// wants the detail.
const SECTIONS = ['results', 'money', 'size', 'payouts', 'versus', 'days', 'risk']
const OPEN_FIRST = ['results', 'money']
// Which sections this browser keeps open, so a fold stays folded from one
// visit to the next. A convenience only: without storage the defaults stand.
export const OPEN_KEY = 'tb.recap-open.v1'

function useOpen() {
  const [open, setOpen] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem(OPEN_KEY))
      if (Array.isArray(v)) return new Set(v.filter((id) => SECTIONS.includes(id)))
    } catch { /* no storage, or nothing kept: the defaults */ }
    return new Set(OPEN_FIRST)
  })
  const keep = (next) => {
    setOpen(next)
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...next])) } catch { /* kept for this visit only */ }
  }
  const toggle = (id) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    keep(next)
  }
  const all = (on) => keep(new Set(on ? SECTIONS : []))
  return { open, toggle, all }
}

/** The first of the month `d` is in, local midnight. */
const monthOf = (d) => new Date(d.getFullYear(), d.getMonth(), 1)

const pct = (v) => `${v > 0 ? '+' : ''}${fmt(v, 2)}%`
const usd = (v) => `$${fmt(v, 2)}`
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * A month, as a trader's journal would sum it up, with
 * every group of figures drawn rather than listed, in panels grouped as the
 * trade tracker's analytics page groups them. Each group is a section that
 * folds under its header, see Section below:
 *
 *  - results, on a lit band: the net, in white whichever way it went, with
 *    the winners against the losers as a split bar, and the ROI; the win
 *    rate as a ring of won, lost and even.
 *  - capital and expectancy: the positions' total size against that size plus
 *    what they made, as two bars on one scale, the ROI said in words; and the
 *    expectancy, what a position made on average.
 *  - trade size: the smallest, median, average and largest size, then the
 *    four sizes of position, each what it made.
 *  - payouts: what a winner paid on its size; and the win rate on a track
 *    from 0 to 100% with a mark where it would break even.
 *  - wins vs losses: mirrored bars for the count, the average, the largest
 *    and the total, with the profit factor under them. It is the total won
 *    over the total lost, so the Total row, both bars on one scale, is its
 *    picture; a ratio with no top has no scale of its own to draw it on.
 *  - days: the days that ended up against those that ended down, the best,
 *    the worst and the busiest; and what each day of the week made.
 *  - risk: the latest positions as W and L, the streaks as bars; and the
 *    drawdown.
 *
 * Green and red mark wins and losses wherever they are drawn; the purple is
 * for what is neither, like the profit factor.
 *
 * The month is the recap's own, picked in its head, and starts on the month
 * running now. It does not follow the calendar: a day pressed there
 * narrows the position history, not this. Every part keeps its height
 * whatever it holds, so the page never shifts when the month changes. See
 * dayRecap in calendar.js and tradeStats in recap.js for each figure.
 *
 * `port` is /api/portfolio's answer, for the month's balance change, or null
 * while it is still being read.
 */
export default function Recap({ port = null }) {
  const [month, setMonth] = useState(() => monthOf(new Date()))
  const from = month.getTime()
  // The month's last millisecond, allowed to run past now: the server reads
  // one past now as now.
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime() - 1
  const title = month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  const daily = useMemo(() => dailyPnl(port), [port])
  const change = total(monthDays(month), daily)
  const start = valueAt(port, from)
  const canNext = from < monthOf(new Date()).getTime()
  const begun = from <= Date.now()
  // The end as given: the server reads one past now as now, and clamping it
  // here would make a new window, and a new read, on every render.
  const window = useMemo(() => (begun ? { from, to } : null), [begun, from, to])
  const positions = useWhole('positions', window)
  const r = dayRecap({ positions: positions.rows, change, start })
  const s = useMemo(() => tradeStats(positions.rows), [positions.rows])

  const ready = begun && positions.loaded
  const failed = begun && positions.error
  const reading = positions.notices.some((n) => n.code === 'reading') || positions.next
  const closed = ready && s.count > 0
  const ifReady = (ok, f) => (ready && ok ? f() : null)
  const { open, toggle, all } = useOpen()
  const phone = useIsPhone()
  const allOpen = SECTIONS.every((id) => open.has(id))

  return (
    <section className="prof-card prof-recap" aria-label={`Recap of ${title}`}>
      {/* Laid out as the calendar is: the heading, with the way to open or
          fold every section where the calendar has its views, then the month
          on the same PeriodNav, with anything to say about it at the row's
          end, so a note coming or going never moves the page. */}
      <header className="prof-card-head">
        <h2 className="prof-h">Recap</h2>
        <button type="button" className="recap-all" onClick={() => all(!allOpen)}>
          {allOpen ? 'Fold all' : 'Open all'}
        </button>
      </header>

      <PeriodNav
        title={title}
        prevLabel="Previous month"
        nextLabel="Next month"
        canNext={canNext}
        onStep={(n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))}
      >
        {begun && !ready && <span className="spin" role="status" aria-label="Reading the period" />}
        {failed ? (
          <span className="recap-note prof-error" title={failed}>{failed}</span>
        ) : ready && reading ? (
          <span className="recap-note dim">Still reading from the exchange; the figures may grow.</span>
        ) : null}
      </PeriodNav>

      <div className="recap">

      <Section
        id="results"
        title="Results"
        open={open.has('results')}
        onToggle={toggle}
      >
        <div className="rc-row rc-answer">
          <div className="rc-panel">
            <h3 className="rc-h">Net Realized P&L</h3>
            <div className="rc-net-v num">{ready ? signedUsd(s.net) : '-'}</div>
            <Split a={ready ? r.profit : 0} b={ready ? -r.loss : 0} label={(p) => `Profits ${fmt(p, 0)}% of profits and losses`} />
            <dl className="rc-pair">
              <Stat label="Total Profits" value={ready ? signedUsd(r.profit) : null} />
              <Stat label="Total Losses" value={ready ? signedUsd(r.loss) : null} end />
            </dl>
            <dl className="rc-foot">
              <Stat label="Balance Change" v={r.change} value={r.pct == null ? null : pct(r.pct)} sub={r.change == null ? null : signedUsd(r.change)} />
              <Stat label="ROI" v={ready ? s.roi : null} value={ifReady(s.roi != null, () => pct(s.roi))} />
            </dl>
          </div>

          <div className="rc-panel">
            <h3 className="rc-h">Wins and Losses</h3>
            <div className="rc-win-body">
              <Ring wins={closed ? s.wins : 0} losses={closed ? s.losses : 0} even={closed ? s.even : 0}>
                <dl className="rc-ring-mid">
                  <Stat
                    label="Win Rate"
                    value={ready && s.winRate != null ? `${fmt(s.winRate, 1)}%` : null}
                    sub={closed ? `${s.wins} of ${s.count} won` : null}
                  />
                </dl>
              </Ring>
              <div className="rc-win-side">
                <ul className="rc-legend">
                  <li><i className="up" />Won<b className="num">{closed ? s.wins : '-'}</b></li>
                  <li><i className="down" />Lost<b className="num">{closed ? s.losses : '-'}</b></li>
                  <li><i className="even" />Even<b className="num">{closed ? s.even : '-'}</b></li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Section
        id="money"
        title="Capital and Expectancy"
        open={open.has('money')}
        onToggle={toggle}
      >
        <div className="rc-row">
          <div className="rc-panel">
            <h3 className="rc-h">Total Size and Return</h3>
            <Money putIn={ready ? s.putIn : null} gotBack={ready ? s.gotBack : null} />
            <p className="rc-money-say dim">
              {ready && s.roi != null ? (
                <>You {s.roi >= 0 ? 'made' : 'lost'} <b>{usd(Math.abs(s.roi))}</b> for every $100 of size.</>
              ) : <>&nbsp;</>}
            </p>
          </div>
          <div className="rc-panel">
            <h3 className="rc-h">Expectancy</h3>
            <dl className="rc-big">
              <Stat label="Avg P&L per Trade" v={ready ? s.avg : null} value={ifReady(s.avg != null, () => signedUsd(s.avg))} sub={closed ? `Over ${plural(s.count, 'position')}` : null} />
            </dl>
            <dl className="rc-foot">
              <Stat label="Avg Win" v={ready ? s.avgWin : null} value={ifReady(s.avgWin != null, () => signedUsd(s.avgWin))} />
              <Stat label="Avg Loss" v={ready ? s.avgLoss : null} value={ifReady(s.avgLoss != null, () => signedUsd(s.avgLoss))} />
            </dl>
          </div>
        </div>
      </Section>

      <Section
        id="size"
        title="Trade Size"
        open={open.has('size')}
        onToggle={toggle}
      >
        <div className="rc-row one">
          <div className="rc-panel">
            <h3 className="rc-h">P&L by Position Size</h3>
            <Spread sizes={ready ? s.sizes : null} largest={ready ? s.largest : null} />
            <Tiers tiers={ready ? s.tiers : []} />
          </div>
        </div>
      </Section>

      <Section
        id="payouts"
        title="Payouts"
        open={open.has('payouts')}
        onToggle={toggle}
      >
        <div className="rc-row">
          <div className="rc-panel">
            <h3 className="rc-h">What Winners Paid</h3>
            <dl className="rc-big">
              <Stat label="Avg Win Pays" value={ifReady(s.winPays != null, () => pct(s.winPays))} sub={ready && s.winPays != null ? 'Profit on a winner\'s size' : null} />
            </dl>
            <dl className="rc-foot">
              <Stat label="Best Payout" value={ifReady(!!s.bestPayout, () => pct(s.bestPayout.payout))} sub={ready && s.bestPayout ? s.bestPayout.symbol : null} />
              <Stat label="Biggest Win" v={ready ? s.bestWin?.pnl : null} value={ifReady(!!s.bestWin, () => signedUsd(s.bestWin.pnl))} sub={ready && s.bestWin ? s.bestWin.symbol : null} />
            </dl>
          </div>
          <div className="rc-panel">
            <h3 className="rc-h">Break-even Win Rate</h3>
            <BreakEven winRate={closed ? s.winRate : null} need={closed ? s.breakEven : null} />
          </div>
        </div>
      </Section>

      <Section
        id="versus"
        title="Wins vs Losses"
        open={open.has('versus')}
        onToggle={toggle}
      >
        <div className="rc-row one">
          <div className="rc-panel">
            <h3 className="rc-h">Wins vs Losses</h3>
            <div className="rc-vs-key" aria-hidden="true"><span><i className="down" />Losses</span><span>Wins<i className="up" /></span></div>
            <ol className="rc-vs">
              <Versus label="Count" win={closed ? s.wins : null} loss={closed ? s.losses : null} show={String} />
              <Versus label="Average" win={ready ? s.avgWin : null} loss={ready ? s.avgLoss : null} show={signedUsd} />
              <Versus label="Largest" win={ready ? s.bestWin?.pnl : null} loss={ready ? s.worstLoss?.pnl : null} show={signedUsd} winSub={ready ? s.bestWin?.symbol : null} lossSub={ready ? s.worstLoss?.symbol : null} />
              <Versus label="Total" win={closed ? r.profit : null} loss={closed ? r.loss : null} show={signedUsd} />
            </ol>
            <dl className="rc-foot">
              <Stat
                label="Profit Factor"
                value={ifReady(s.profitFactor != null || s.wins > 0, () => (s.profitFactor != null ? fmt(s.profitFactor, 2) : 'No losses'))}
                sub={ready && (s.profitFactor != null || s.wins > 0) ? 'Total won over total lost' : null}
              />
              <Stat label="Win/Loss Ratio" value={ifReady(s.winLoss != null, () => fmt(s.winLoss, 2))} sub={ready && s.winLoss != null ? 'Avg win over avg loss' : null} />
            </dl>
          </div>
        </div>
      </Section>

      <Section
        id="days"
        title="Days"
        open={open.has('days')}
        onToggle={toggle}
      >
        <div className="rc-row">
          <div className="rc-panel">
            <h3 className="rc-h">Green and Red Days</h3>
            <Split a={closed ? s.days.green : 0} b={closed ? s.days.red : 0} label={(p) => `Green days ${fmt(p, 0)}% of the days that moved`} />
            <dl className="rc-pair">
              <Stat label="Green Days" value={closed ? String(s.days.green) : null} />
              <Stat label="Red Days" value={closed ? String(s.days.red) : null} end />
            </dl>
            <dl className="rc-foot">
              <Stat label="Best Day" v={closed ? s.days.best.pnl : null} value={closed ? signedUsd(s.days.best.pnl) : null} sub={closed ? dayName(s.days.best.day) : null} />
              <Stat label="Worst Day" v={closed ? s.days.worst.pnl : null} value={closed ? signedUsd(s.days.worst.pnl) : null} sub={closed ? dayName(s.days.worst.day) : null} />
              <Stat label="Avg P&L per Day" v={closed ? s.days.average : null} value={closed ? signedUsd(s.days.average) : null} sub={closed ? `Over ${plural(s.days.count, 'day')} traded` : null} />
              <Stat label="Positions per Day" value={closed ? fmt(s.days.perDay, 1) : null} sub={closed ? 'On days you traded' : null} />
              <Stat label="Busiest Day" value={closed ? plural(s.days.busiest.count, 'position') : null} sub={closed ? dayName(s.days.busiest.day) : null} />
            </dl>
          </div>
          <div className="rc-panel">
            <h3 className="rc-h">P&L by Weekday</h3>
            <Weekdays days={closed ? s.weekdays : null} compact={phone} />
          </div>
        </div>
      </Section>

      <Section
        id="risk"
        title="Risk"
        open={open.has('risk')}
        onToggle={toggle}
      >
        <div className="rc-row">
          <div className="rc-panel">
            <h3 className="rc-h">Form and Streaks</h3>
            <Form outcomes={closed ? s.form : []} />
            <div className="rc-streaks">
              <dl className={`rc-streak-now ${closed ? toneOf(s.current) : ''}`}>
                <Stat label="Current Streak" value={closed ? runOf(s.current) : null} sub={closed ? 'Where the period ended' : null} />
              </dl>
              <ol className="rc-streak-bars">
                <Bar label="Longest Win Streak" tone="up" n={closed ? s.longestWin : null} of={Math.max(s.longestWin, s.longestLoss)} show={(n) => plural(n, 'win')} />
                <Bar label="Longest Loss Streak" tone="down" n={closed ? s.longestLoss : null} of={Math.max(s.longestWin, s.longestLoss)} show={(n) => plural(n, 'loss', 'losses')} />
              </ol>
            </div>
          </div>
          <div className="rc-panel">
            <h3 className="rc-h">Drawdown</h3>
            <dl className="rc-big">
              <Stat
                label="Max Drawdown"
                v={ready && s.drawdown > 0 ? -1 : null}
                value={ready ? (s.drawdown > 0 ? signedUsd(-s.drawdown) : '$0.00') : null}
                sub={ready ? 'Largest fall from a high, position by position' : null}
              />
            </dl>
            <dl className="rc-foot">
              <Stat label="Biggest Loss" v={ready ? s.worstLoss?.pnl : null} value={ifReady(!!s.worstLoss, () => signedUsd(s.worstLoss.pnl))} sub={ready && s.worstLoss ? s.worstLoss.symbol : null} />
              <Stat label="Losses" value={closed ? String(s.losses) : null} sub={closed ? `Of ${plural(s.count, 'position')}` : null} />
            </dl>
          </div>
        </div>
      </Section>
      </div>
    </section>
  )
}

/**
 * One part of the recap that folds away under its header. The whole header
 * is the button, a chevron at its left pointing down when open. Folded, the
 * header is the part's name and nothing from inside it.
 */
function Section({ id, title, open, onToggle, children }) {
  const body = `rc-sec-${id}`
  return (
    <div className={`rc-sec ${open ? 'open' : ''}`}>
      <button
        type="button"
        className="rc-sec-head"
        aria-expanded={open}
        aria-controls={open ? body : undefined}
        onClick={() => onToggle(id)}
      >
        <Icon id="chevron" size={14} className="rc-sec-chev" />
        <span className="rc-sec-title">{title}</span>
      </button>
      {open && <div id={body} className="rc-sec-body">{children}</div>}
    </div>
  )
}

/**
 * One figure: its name, the figure, and a line under it. A figure not known
 * is a dash, and the line under it holds its place when empty, so every cell
 * in a row is the same height whatever it has to say. `v` puts the small
 * green or red triangle in front of a figure whose direction matters.
 */
function Stat({ label, value, v = null, sub = null, end = false }) {
  return (
    <div className={`recap-cell ${end ? 'end' : ''}`}>
      <dt>{label}</dt>
      <dd className="num">{value == null ? '-' : <>{v != null && <Trend v={v} />}{value}</>}</dd>
      <dd className="recap-sub">{sub ?? <>&nbsp;</>}</dd>
    </div>
  )
}

/** A run as the streak figures write it: 3 wins, 2 losses, or none. */
function runOf(n) {
  if (n > 0) return plural(n, 'win')
  if (n < 0) return plural(-n, 'loss', 'losses')
  return 'None'
}

/** A day as the day figures name it: Tue 28 Oct. */
function dayName(ms) {
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

/**
 * Two counts that pull against each other as one bar split where they meet,
 * green for the first and red for the second: profits against losses, or
 * green days against red. An empty track when there is neither.
 */
function Split({ a, b, label }) {
  const whole = a + b
  const share = whole > 0 ? (a / whole) * 100 : null
  return (
    <div className="rc-split" role="img" aria-label={share == null ? 'Nothing either way' : label(share)}>
      {share != null && share > 0 && <i className="up" style={{ flexBasis: `${share}%` }} />}
      {share != null && share < 100 && <i className="down" style={{ flexBasis: `${100 - share}%` }} />}
    </div>
  )
}

/**
 * Wins, losses and evens around a ring, a gap of the card's ground between
 * them, the win rate written in the middle. The win rate that would break
 * even is drawn under Payouts, see BreakEven. Drawn with pathLength 100, so
 * each arc's length is its share, starting at the top and going clockwise.
 */
function Ring({ wins, losses, even, children }) {
  const n = wins + losses + even
  const gap = n > 1 ? 1.2 : 0
  const arcs = []
  let at = 0
  for (const [k, c] of [['up', wins], ['down', losses], ['even', even]]) {
    if (!c) continue
    const len = (c / n) * 100
    if (len > gap) arcs.push({ k, dash: len - gap, at })
    at += len
  }
  return (
    <div className="rc-ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="track" cx="50" cy="50" r="42" pathLength="100" />
        {arcs.map((arc) => (
          <circle
            key={arc.k}
            className={arc.k}
            cx="50"
            cy="50"
            r="42"
            pathLength="100"
            strokeDasharray={`${arc.dash} ${100 - arc.dash}`}
            strokeDashoffset={-arc.at}
          />
        ))}
      </svg>
      {children}
    </div>
  )
}

/**
 * One measure, wins against losses, as two bars out from a name in the
 * middle: losses to the left in red, wins to the right in green, both on the
 * row's own scale, so the longer side is the one that weighed more.
 */
function Versus({ label, win, loss, show, winSub = null, lossSub = null }) {
  const w = win == null ? 0 : Math.abs(win)
  const l = loss == null ? 0 : Math.abs(loss)
  const most = Math.max(w, l)
  const known = win != null || loss != null
  return (
    <li className="rc-vs-row" aria-label={`${label}: wins ${win == null ? 'none' : show(win)}, losses ${loss == null ? 'none' : show(loss)}`}>
      <span className="rc-vs-v num">{loss == null ? '-' : show(loss)}{lossSub && <small>{lossSub}</small>}</span>
      <span className="rc-vs-bar left" aria-hidden="true">{known && l > 0 && <i className="down" style={{ width: `${(l / most) * 100}%` }} />}</span>
      <span className="rc-vs-label">{label}</span>
      <span className="rc-vs-bar" aria-hidden="true">{known && w > 0 && <i className="up" style={{ width: `${(w / most) * 100}%` }} />}</span>
      <span className="rc-vs-v num end">{win == null ? '-' : show(win)}{winSub && <small>{winSub}</small>}</span>
    </li>
  )
}

/**
 * The latest positions as a row of W and L, oldest on the left, so how the
 * period went and how it ended read like a form guide. Always FORM places,
 * the ones not filled left as outlines, so the row keeps its length.
 */
function Form({ outcomes }) {
  const slots = Array.from({ length: FORM }, (_, i) => outcomes[i - (FORM - outcomes.length)] ?? null)
  return (
    <div className="rc-form-wrap">
      <ol className="rc-form" aria-label={outcomes.length ? `Latest ${outcomes.length} positions, oldest first: ${outcomes.join(' ')}` : 'No positions'}>
        {slots.map((o, i) => (
          <li key={i} className={o === 'W' ? 'up' : o === 'L' ? 'down' : o === 'E' ? 'even' : 'none'}>{o ?? ''}</li>
        ))}
      </ol>
      <div className="rc-form-scale dim"><span>Older</span><span>Latest</span></div>
    </div>
  )
}

/** One streak as a labelled bar, on a scale shared with its neighbour. */
function Bar({ label, tone, n, of, show }) {
  return (
    <li className="rc-sbar">
      <span className="rc-sbar-label">{label}</span>
      <span className="rc-sbar-track" aria-hidden="true">{n > 0 && of > 0 && <i className={tone} style={{ width: `${(n / of) * 100}%` }} />}</span>
      <b className="num">{n == null ? '-' : show(n)}</b>
    </li>
  )
}

/** How spread the sizes were: the smallest, median, average and largest. */
/**
 * The period's positions by size, and that size with what they made, as two
 * bars on one scale, the larger the full width. Total size is every
 * position's size at its entry, the same size ROI and the payouts are read
 * on; the second is that and what the positions made, after fees and funding.
 * A history row carries no margin, so the size is what there is to measure
 * against.
 *
 * Named for size, not money: these were "Put In" and "Got Back", which read
 * as cash in and cash out, and on a 20x position the size is twenty times
 * the money that was put up. Nor is it volume, which counts every fill, so a
 * position opened and closed counts twice there and once here.
 */
function Money({ putIn, gotBack }) {
  const top = Math.max(putIn ?? 0, gotBack ?? 0)
  const row = (label, sub, v, tone) => (
    <li className="rc-money-row" aria-label={`${label}: ${v == null ? 'none' : usd(v)}`}>
      <span className="rc-money-label">{label}<small className="dim">{sub}</small></span>
      <b className="num">{v == null ? '-' : usd(v)}</b>
      <span className="rc-money-track" aria-hidden="true">{v > 0 && top > 0 && <i className={tone} style={{ width: `${(v / top) * 100}%` }} />}</span>
    </li>
  )
  return (
    <ol className="rc-money">
      {row('Total Size', 'Every position\'s size at entry', putIn, 'in')}
      {row('Size + P&L', 'Total size plus what it made', gotBack, 'back')}
    </ol>
  )
}

/**
 * The win rate on a track from 0 to 100%, with a mark at the win rate the
 * period needed to break even, see breakEven in recap.js, and a line saying
 * how far above or below it the period came. The track has real ends, so it
 * is drawn straight; the mark is the period's own, from its average win and
 * average loss, not a line anybody picked.
 */
function BreakEven({ winRate, need }) {
  const known = winRate != null && need != null
  const gap = known ? winRate - need : null
  const at = known ? Math.min(Math.max(need, 0), 100) : null
  return (
    <div className="rc-be">
      <div className="rc-be-plot" aria-hidden="true">
        {known && <b className="rc-be-label num" style={{ left: `${at}%` }}>{`${fmt(need, 1)}%`}</b>}
        <span className="rc-be-track">{known && <i style={{ width: `${Math.min(Math.max(winRate, 0), 100)}%` }} />}</span>
        {known && <i className="rc-be-mark" style={{ left: `${at}%` }} />}
      </div>
      <div className="rc-be-scale dim" aria-hidden="true"><span>0%</span><span>100%</span></div>
      <p className="rc-be-say dim">
        {known ? (
          <>You need <b>{fmt(need, 1)}%</b> wins to break even. You are at <b>{fmt(winRate, 1)}%</b>, {plural(Number(fmt(Math.abs(gap), 1)), 'point')} {gap >= 0 ? 'above' : 'below'}.</>
        ) : 'Needs at least one win and one loss.'}
      </p>
    </div>
  )
}

function Spread({ sizes, largest }) {
  const top = largest?.size ?? null
  const has = sizes && top && sizes.smallest != null
  return (
    <div className="rc-spread">
      <dl className="rc-spread-key">
        <Stat label="Smallest Size" value={has ? usd(sizes.smallest) : null} />
        <Stat label="Median Size" value={has ? usd(sizes.median) : null} />
        <Stat label="Average Size" value={has ? usd(sizes.average) : null} />
        <Stat label="Largest Position" value={has ? usd(top) : null} sub={has ? largest.symbol : null} end />
      </dl>
    </div>
  )
}

/**
 * What each day of the week made, Monday first, as a bar up or down from a
 * zero across the middle, all seven on one scale. A day with nothing closed
 * on it is an empty column, so the chart keeps its seven places. `compact`
 * writes the figures without their cents, for a phone's narrow columns.
 */
function Weekdays({ days, compact = false }) {
  const rows = days || WEEKDAYS.map((name) => ({ name, count: 0, pnl: 0 }))
  const most = Math.max(0, ...rows.map((d) => Math.abs(d.pnl)))
  return (
    <ol className="rc-week-chart">
      {rows.map((d) => {
        const h = most > 0 ? (Math.abs(d.pnl) / most) * 50 : 0
        return (
          <li key={d.name} aria-label={`${d.name}: ${d.count ? `${signedUsd(d.pnl)} over ${plural(d.count, 'position')}` : 'nothing closed'}`}>
            <span className="rc-week-v num">{d.count ? (compact ? compactUsd(d.pnl) : signedUsd(d.pnl)) : ' '}</span>
            <span className="rc-week-track" aria-hidden="true">
              {d.count > 0 && d.pnl !== 0 && (
                <i className={toneOf(d.pnl)} style={d.pnl > 0 ? { bottom: '50%', height: `${h}%` } : { top: '50%', height: `${h}%` }} />
              )}
            </span>
            <span className="rc-week-name">{d.name}</span>
            <span className="rc-week-n dim">{d.count ? plural(d.count, 'pos', 'pos') : ' '}</span>
          </li>
        )
      })}
    </ol>
  )
}

// The height of each step of the tier mark, on its 16 grid, lowest first.
const STEP_Y = [14, 10, 6, 2]

/**
 * A tier's mark: four steps climbing to the right, lit as far as the tier's
 * own, so each size up is a step higher. A staircase rather than a row of
 * bars, which read as a signal meter.
 */
function Steps({ n }) {
  return (
    <svg className="rc-tier-rank" viewBox="0 0 16 16" aria-hidden="true">
      {STEP_Y.map((y, k) => (
        <path key={k} className={k <= n ? 'on' : ''} d={k === 0 ? `M0 ${y}H4` : `M${4 * k} ${STEP_Y[k - 1]}V${y}H${4 * k + 4}`} />
      ))}
    </svg>
  )
}

/**
 * The four sizes of position, one row each: its name, the sizes it holds and
 * how many, what it made as a bar from a zero all four share, and the figure
 * with its return on the size traded in it. Always four rows, with dashes
 * for a tier nothing fell into, so the chart keeps its height.
 */
function Tiers({ tiers }) {
  const rows = tiers.length > 0 ? tiers : TIERS.map((name) => ({ name, count: 0 }))
  const most = Math.max(0, ...rows.map((t) => Math.abs(t.pnl || 0)))
  return (
    <ol className="rc-tiers">
      {rows.map((t, i) => {
        const has = t.count > 0
        const w = has && most > 0 ? (Math.abs(t.pnl) / most) * 50 : 0
        return (
          <li key={t.name} className="rc-tier" aria-label={`${t.name} positions`}>
            <div className="rc-tier-name">
              <Steps n={i} />
              <span>
                <b>{t.name}</b>
                <span className="dim">{has ? `${t.range}, ${plural(t.count, 'position')}` : 'No positions'}</span>
              </span>
            </div>
            <div className="rc-tier-bar" aria-hidden="true">
              {has && t.pnl !== 0 && (
                <i
                  className={toneOf(t.pnl)}
                  style={t.pnl > 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }}
                />
              )}
            </div>
            <div className="rc-tier-fig">
              <span className={`rc-tier-pnl num ${has ? toneOf(t.pnl) : ''}`}>{has ? signedUsd(t.pnl) : '-'}</span>
              <span className="rc-tier-roi num">{has && t.roi != null ? `${pct(t.roi)} ROI` : ' '}</span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

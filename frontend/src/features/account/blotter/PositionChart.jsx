import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fetchPositionChart } from '../../../shared/api/history.js'
import { exact } from '../../../shared/lib/decimal.js'
import { fmt } from '../../../shared/lib/format.js'
import { stamp } from './History.jsx'
import { TAG_H, TIP, layout, placeTags, priceTicks, tickPlaces, timeTicks } from './positionChart.js'

// The chart under an opened row of the position history: the candles around
// the position, and every fill it took marked where it happened: a BUY tag
// under the candles pointing up at it, a SELL tag over them pointing down,
// both in one light neutral colour so they stand out from the candles and
// never cover one.
//
// Nothing else on it. A shaded span for the time held and lines at the
// average entry and close were tried and read as noise: the arrows already
// say where it opened and closed, and the averages are in the figures above.
//
// The daemon keeps a closed position's chart once it is whole, so after the
// first look this is one row from the database and nothing asked of the
// exchange. See internal/account/position_chart.go. A chart already drawn in
// this tab is kept here too, so closing and opening a row again asks nothing.

const HEIGHT = 260
// The whole box: the drawing, the space above it and the candle size under
// it. The same while it is read, so the row does not grow when the candles
// land.
const BOX_H = HEIGHT + 40

// Charts read in this tab, by position. Only whole ones: a chart whose last
// candle had not closed is asked for again next time, when it may be.
const seen = new Map()
const keyOf = (venue, p) => `${venue}:${p.symbol}:${p.id}`
const whole = (c) => c.step_ms > 0 && c.to_ms + c.step_ms <= Date.now()

/** The box's width, followed as the panel is resized. */
function useWidth(ref) {
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    setW(el.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

export default function PositionChart({ p, venue }) {
  const v = p.venue || venue
  const key = keyOf(v, p)
  const [state, setState] = useState(() => ({ chart: seen.get(key) || null, error: '' }))
  const box = useRef(null)
  const width = useWidth(box) || 640

  useEffect(() => {
    if (seen.has(key)) return undefined
    let alive = true
    fetchPositionChart({ venue: v, symbol: p.symbol, id: p.id })
      .then((c) => {
        if (whole(c)) seen.set(key, c)
        if (alive) setState({ chart: c, error: '' })
      })
      .catch((e) => { if (alive) setState({ chart: null, error: String(e?.message || e) }) })
    return () => { alive = false }
  }, [key, v, p.symbol, p.id])

  const { chart, error } = state
  let body
  if (error) {
    body = <p className="pos-chart-note">{error}</p>
  } else if (!chart) {
    body = <div className="pos-chart-note" role="status" aria-label="Reading the chart"><span className="spin" /></div>
  } else if (!chart.bars?.length) {
    body = <p className="pos-chart-note">The exchange no longer keeps candles from this far back.</p>
  } else {
    body = <Drawn chart={chart} width={width} />
  }
  return (
    <div className="pos-chart" ref={box} style={{ height: BOX_H }}>
      {body}
    </div>
  )
}

function Drawn({ chart, width }) {
  const g = layout(chart, width, HEIGHT)
  const { ticks, step } = priceTicks(g.lo, g.hi, 5)
  const tdp = Math.max(tickPlaces(step), 0)
  const times = timeTicks(chart, g.plotW)
  const body = Math.max(1, Math.min(g.slot * 0.7, 14))
  const buys = chart.fills.filter((f) => f.side === 'buy').length
  const sells = chart.fills.length - buys
  const long = chart.side === 'long'
  const label = `${chart.symbol} ${long ? 'long' : 'short'} on ${chart.interval} candles, ${buys} ${buys === 1 ? 'buy' : 'buys'} and ${sells} ${sells === 1 ? 'sell' : 'sells'}`

  return (
    <>
      <svg className="pos-chart-svg" width={width} height={HEIGHT} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="pos-chart-grid" x1={0} x2={g.plotW} y1={g.yOf(t)} y2={g.yOf(t)} />
            <text className="pos-chart-axis" x={g.plotW + 8} y={g.yOf(t) + 3.5}>{fmt(t, tdp)}</text>
          </g>
        ))}
        {times.map((t) => (
          <text key={t.i} className="pos-chart-axis" x={(t.i + 0.5) * g.slot} y={HEIGHT - 5} textAnchor="middle">{t.label}</text>
        ))}
        {chart.bars.map((b) => {
          const x = g.xOf(b.t)
          const up = b.c >= b.o
          const top = g.yOf(Math.max(b.o, b.c))
          const h = Math.max(1, g.yOf(Math.min(b.o, b.c)) - top)
          return (
            <g key={b.t} className={up ? 'pos-chart-up' : 'pos-chart-down'}>
              <line x1={x} x2={x} y1={g.yOf(b.h)} y2={g.yOf(b.l)} />
              <rect x={x - body / 2} y={top} width={body} height={h} />
            </g>
          )
        })}
        {/* After the candles, so a tag is never under one. Where each goes
            is placeTags': clear of every candle it spans. */}
        {placeTags(chart, g).map(({ fill: f, buy, word, x, left, w, tipY, top }, i) => {
          const tip = buy
            ? `M${x} ${tipY} l${-TIP} ${TIP} h${TIP * 2} z`
            : `M${x} ${tipY} l${-TIP} ${-TIP} h${TIP * 2} z`
          return (
            <g key={`${f.at_ms}:${i}`} className={`pos-chart-fill ${buy ? 'buy' : 'sell'}`}>
              <title>{`${buy ? 'Buy' : 'Sell'} ${exact(f.qty)} at ${exact(f.price)}, ${stamp(f.at_ms)}`}</title>
              <path d={tip} />
              <rect x={left} y={top} width={w} height={TAG_H} rx={3} />
              <text x={left + w / 2} y={top + TAG_H / 2 + 4} textAnchor="middle">{word}</text>
            </g>
          )
        })}
      </svg>
      {/* Not .micro: its capitals made "1m candles" read as a month. */}
      <div className="pos-chart-key dim">{chart.interval} candles</div>
    </>
  )
}

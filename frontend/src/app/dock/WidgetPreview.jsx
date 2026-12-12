// A small picture of each widget, for its card in the widget hub.
//
// Drawn rather than screenshotted: a screenshot is a market and a moment, it
// goes stale the day it is taken and it is the wrong colours under every theme
// but the one it was taken in. These are the widget's shape in the terminal's
// own colours (--bid, --ask, --text, --dim, --line, see hub.css), with figures
// that only have to look like figures.

const W = 216
const H = 112

// The ladder: four asks over the touch, four bids under it, each a price and a
// size with its depth bar behind it, leaning on the right edge as the book's do.
function Book() {
  const asks = [['63,135', '0.41', 0.35], ['63,130', '1.92', 0.8], ['63,125', '0.66', 0.45], ['63,120', '1.20', 0.6]]
  const bids = [['63,110', '1.48', 0.7], ['63,105', '0.52', 0.4], ['63,100', '2.10', 0.95], ['63,095', '0.83', 0.5]]
  const ladder = (rows, top, side) => rows.map(([px, size, w], i) => (
    <g key={`${side}${i}`} transform={`translate(0 ${top + i * 12})`}>
      <rect className={`pv-${side}-bar`} x={W - 8 - w * 96} y="0" width={w * 96} height="10" rx="1" />
      <text className={`pv-${side}`} x="8" y="8.5">{px}</text>
      <text className="pv-text" x={W - 12} y="8.5" textAnchor="end">{size}</text>
    </g>
  ))
  return (
    <>
      {ladder(asks, 0, 'ask')}
      <text className="pv-mid" x="8" y="61">63,115</text>
      {ladder(bids, 66, 'bid')}
    </>
  )
}

function Trades() {
  const rows = [
    ['63,118', '$24.7K', true], ['63,117', '$1.2K', true], ['63,115', '$68.0K', false],
    ['63,115', '$3.4K', false], ['63,116', '$12.9K', true], ['63,114', '$860', false],
  ]
  return rows.map(([px, size, buy], i) => (
    <g key={i} transform={`translate(0 ${4 + i * 17.5})`}>
      <rect className={buy ? 'pv-buy-row' : 'pv-sell-row'} x="4" y="0" width={W - 8} height="15" rx="2" />
      <text className={buy ? 'pv-bid' : 'pv-ask'} x="12" y="11">{px}</text>
      <text className="pv-text" x="140" y="11" textAnchor="end">{size}</text>
      <text className="pv-dim" x={W - 12} y="11" textAnchor="end">17:07:4{i}</text>
    </g>
  ))
}

function Funding() {
  const bars = [0.7, 0.8, 0.6, 0.9, 1, 0.8, 0.5, 0.3, -0.3, -0.5, -0.2, 0.3, 0.6, 0.8, 0.9, 1, 0.8, 0.7, 0.9, 1]
  return (
    <>
      <text className="pv-dim pv-sm" x="8" y="14">Funding rate (1h)</text>
      <text className="pv-big pv-text" x="8" y="38">+0.0013%</text>
      <text className="pv-text pv-sm" x="8" y="54">Longs pay shorts</text>
      {bars.map((v, i) => (
        <rect
          key={i}
          className={v > 0 ? 'pv-fund-up' : 'pv-fund-down'}
          x={8 + i * 10.1}
          y={v > 0 ? 76 - v * 12 : 76}
          width="7"
          height={Math.abs(v) * 12}
        />
      ))}
      {[['Open interest', '38.0K BTC'], ['Open interest value', '$2.38B']].map(([k, v], i) => (
        <g key={k}>
          <text className="pv-dim pv-sm" x="8" y={94 + i * 13}>{k}</text>
          <text className="pv-text pv-sm" x={W - 8} y={94 + i * 13} textAnchor="end">{v}</text>
        </g>
      ))}
    </>
  )
}

// Two followed wallets: a name and what it is worth, its open profit, and a
// position or two under it, long or short with its own profit.
function Wallets() {
  const wallets = [
    { name: 'Trader A', value: '$4.21M', pnl: '+$47.1K', up: true, pos: [['BTC', 'Long 20x', '+$31.8K', true], ['ETH', 'Short 10x', '+$15.3K', true]] },
    { name: 'Trader B', value: '$812K', pnl: '-$6.2K', up: false, pos: [['SOL', 'Long 5x', '-$6.2K', false]] },
  ]
  let y = 4
  const out = []
  for (const w of wallets) {
    out.push(
      <g key={w.name} transform={`translate(0 ${y})`}>
        <text className="pv-text" x="8" y="10" fontWeight="600">{w.name}</text>
        <text className="pv-text" x={W - 8} y="10" textAnchor="end" fontWeight="600">{w.value}</text>
        <text className={`pv-sm ${w.up ? 'pv-bid' : 'pv-ask'}`} x="8" y="22">{w.pnl}</text>
      </g>,
    )
    y += 28
    for (const [coin, side, pnl, up] of w.pos) {
      out.push(
        <g key={`${w.name}${coin}`} transform={`translate(0 ${y})`}>
          <circle className="pv-coin" cx="18" cy="6" r="5" />
          <text className="pv-text pv-sm" x="28" y="9">{coin}</text>
          <text className={`pv-sm ${side.startsWith('Long') ? 'pv-bid' : 'pv-ask'}`} x="58" y="9">{side}</text>
          <text className={`pv-sm ${up ? 'pv-bid' : 'pv-ask'}`} x={W - 8} y="9" textAnchor="end">{pnl}</text>
        </g>,
      )
      y += 15
    }
    y += 5
  }
  return out
}

const DRAWN = { book: Book, trades: Trades, funding: Funding, wallets: Wallets }

/** The picture of widget `id`, or nothing for a widget without one. */
export default function WidgetPreview({ id }) {
  const Drawn = DRAWN[id]
  if (!Drawn) return null
  return (
    <svg className="pv" viewBox={`0 0 ${W} ${H}`} width="100%" height={H} aria-hidden="true">
      <Drawn />
    </svg>
  )
}

import { Icon } from '../../shared/ui/Icons.jsx'

// A few bars of a market that went somewhere and came back, as
// [open, close, and the two ends of the wick] in the preview's own units,
// counted down from the top, so a smaller close is a rising bar. Enough of
// each colour that a theme whose down candle disappears into its ground shows
// it here, before it is picked.
const BARS = [
  [18, 14, 20, 12], [14, 16, 18, 12], [16, 10, 17, 8], [10, 12, 14, 9],
  [12, 7, 13, 5], [7, 11, 13, 6], [11, 15, 17, 10], [15, 9, 16, 7],
  [9, 6, 10, 4], [6, 10, 12, 5],
]

// The bars' units onto a near square picture, 44 by 38, with a margin.
const Y = (v) => 3 + (v - 4) * 2
const W = 44
const H = 38

/** A theme in miniature: its candles, outlined, on its own ground. */
export function ThemePreview({ theme }) {
  return (
    <svg className="thm-preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect width={W} height={H} fill={theme.bg} />
      {BARS.map(([o, c, h, l], i) => {
        const up = c <= o
        const x = 3 + i * 4
        const edge = up ? theme.upBorder : theme.downBorder
        const top = Y(Math.min(o, c))
        return (
          <g key={i}>
            <line x1={x + 1.25} x2={x + 1.25} y1={Y(Math.min(h, l))} y2={Y(Math.max(h, l))} stroke={edge} strokeWidth="0.5" />
            <rect
              x={x} y={top} width="2.5" height={Math.max(1, Y(Math.max(o, c)) - top)}
              fill={up ? theme.up : theme.down} stroke={edge} strokeWidth="0.4"
            />
          </g>
        )
      })}
    </svg>
  )
}

/**
 * A theme as the chart theme panel and Browse themes show it: a few of its candles
 * on its own ground, and its name under them. The presets, your own, and
 * every theme in Browse themes are this one tile.
 *
 * `corner` is a small button on the tile's top right corner, beside the tile
 * rather than in it, since a button cannot hold another: the cross that takes
 * a theme off the panel, and in Browse themes the plus or tick that puts it on. It
 * is `{ icon, label, onClick, pressed, tip }`, `tip` being the handlers from
 * useTips. Shown while the tile is hovered or focused, and always on a screen
 * with no pointer to hover with.
 */
export default function ThemeTile({ theme, name = theme.name, on = false, onClick, corner, className = '', ...rest }) {
  const tile = (
    <button
      type="button"
      className={['thm-card', on ? 'on' : '', className].filter(Boolean).join(' ')}
      onClick={onClick}
      aria-pressed={on}
      {...rest}
    >
      <ThemePreview theme={theme} />
      <span className="thm-name">{name}</span>
    </button>
  )
  if (!corner) return tile
  return (
    <div className={['thm-slot', corner.pressed ? 'kept' : ''].filter(Boolean).join(' ')}>
      {tile}
      <button
        type="button"
        className="thm-corner"
        onClick={corner.onClick}
        aria-label={corner.label}
        aria-pressed={corner.pressed}
        {...corner.tip}
      >
        <Icon id={corner.icon} size={10} stroke={2.4} />
      </button>
    </div>
  )
}

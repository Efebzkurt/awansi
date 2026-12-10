/**
 * Every glyph the terminal draws, out of one pack.
 *
 * These used to be hand-drawn paths, a set per component, which meant the same
 * bin was drawn twice and the landing reel kept a third copy of the rail. The
 * pack is Tabler: MIT, outline-only, and stroked in currentColor, which is what
 * the buttons here were already relying on to colour themselves by state.
 *
 * Four ids stay hand-drawn at the bottom of this file. No general icon set has a
 * Fibonacci retracement or a ray, because they are chart-drawing tools rather
 * than interface furniture, and the near misses in the pack (a golden-ratio
 * grid, a bare arrow) say something else. They are drawn on Tabler's own 24
 * grid so the rail does not mix two hands.
 */
import {
  IconChartBar, IconChartAreaLine,
  IconChartCandle, IconArrowsExchange,
  IconAnchor,
  IconArrowDownToArc,
  IconArrowLeft,
  IconArrowNarrowRightDashed,
  IconArrowUpFromArc,
  IconArrowsUpDown,
  IconTransfer,
  IconCash,
  IconChartLine,
  IconCheck,
  IconChevronDown,
  IconColorPicker,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconExternalLink,
  IconInfoCircle,
  IconKey,
  IconWallet,
  IconLayout,
  IconLayoutSidebar,
  IconLayoutSidebarRight,
  IconLayoutGridAdd,
  IconStack2,
  IconLine,
  IconList,
  IconListDetails,
  IconPercentage,
  IconMagnet,
  IconMaximize,
  IconMinimize,
  IconMinus,
  IconMinusVertical,
  IconPalette,
  IconPencil,
  IconPencilPlus,
  IconPlus,
  IconPointer2,
  IconQrcode,
  IconRectangle,
  IconRefresh,
  IconRotate,
  IconRuler2,
  IconSettings,
  IconShare,
  IconStar,
  IconStarFilled,
  IconTrash,
  IconGripVertical,
  IconX,
} from '@tabler/icons-react'

/**
 * The pack's weight, on the grid the pack draws on.
 *
 * The hand here was 1.4 on an 18 grid; Tabler draws on 24, and 1.4 * 24/18 is
 * 1.87. Passing that rather than taking the pack's default of 2 is what keeps
 * the swap invisible: same apparent weight at every size, because both are
 * ratios of the viewBox rather than pixels.
 */
export const STROKE = 1.87

/**
 * The rail's two own tools.
 *
 * Fib is the retracement: levels across the move with the trend it was taken
 * from lying under them. Ray is a line anchored at one end and open at the
 * other, which is the whole difference between it and the trend tool above it.
 */
function IconFib({ size = 24, stroke = 2, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      <path d="M3 5h18M3 10h18M3 14h18M3 19h18" />
      <path d="M5 20L19 4" opacity="0.55" />
    </svg>
  )
}

function IconRay({ size = 24, stroke = 2, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      <path d="M7.8 16.2L19 5" />
      <path d="M3 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
      <path d="M13 5h6v6" />
    </svg>
  )
}

// The two axis-locked rays: an anchor, and the direction it opens in. Drawn from
// the same parts as IconRay above, so the three read as one family on the rail.
function IconHRay({ size = 24, stroke = 2, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      <path d="M8 12h11" />
      <path d="M2 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
      <path d="M16 9l3 3l-3 3" />
    </svg>
  )
}

function IconVRay({ size = 24, stroke = 2, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      <path d="M12 16V5" />
      <path d="M10 20a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
      <path d="M9 8l3 -3l3 3" />
    </svg>
  )
}

/**
 * id -> pack component.
 *
 * The ids are the terminal's words for these things, not the pack's, so the
 * call sites read as what the button does and a later change of pack is this
 * table rather than every component that draws.
 */
const ICONS = {
  // The drawing rail.
  cursor: IconPointer2,
  trend: IconLine,
  ray: IconRay,
  hline: IconMinus,
  hray: IconHRay,
  vline: IconMinusVertical,
  vray: IconVRay,
  fib: IconFib,
  rect: IconRectangle,
  measure: IconRuler2,
  avwap: IconAnchor,
  magnet: IconMagnet,
  eye: IconEye,
  eyeOff: IconEyeOff,
  gear: IconSettings,
  pencil: IconPencil,
  pencilPlus: IconPencilPlus,
  palette: IconPalette,
  eyedropper: IconColorPicker,
  trash: IconTrash,
  grip: IconGripVertical,

  // The watchlist and the header.
  edit: IconEdit,
  share: IconShare,
  check: IconCheck,
  chevron: IconChevronDown,
  plus: IconPlus,
  close: IconX,
  markets: IconList,
  // The chart widget on the desk.
  candles: IconChartCandle,
  // The phone's tab bar: the chart as a line over its area (candles at 20px
  // read as a row of sliders, a settings glyph), the ticket, the market's
  // book and prints as bars, the portfolio as the wallet below, and the
  // watchlist as the star that keeps a market. Each a different shape, so no
  // two read as the same list.
  areaChart: IconChartAreaLine,
  trade: IconArrowsExchange,
  bars: IconChartBar,
  refresh: IconRefresh,
  // Back to the colours a panel shipped with, in its head beside the close.
  reset: IconRotate,

  // The header's exchange button, before a key is on the account.
  key: IconKey,
  // Money in and out of the account, beside the key that trades it.
  wallet: IconWallet,
  // A link that leaves the terminal, to a block explorer.
  external: IconExternalLink,
  // The two ways to deposit, and the way back from either.
  qr: IconQrcode,
  cash: IconCash,
  // Money into the account and out of it, on the profile page's buttons.
  deposit: IconArrowDownToArc,
  withdraw: IconArrowUpFromArc,
  back: IconArrowLeft,
  // USDC moved between a manual account's two balances: beside Avbl on the
  // ticket, and the swap between From and To in the Transfer dialog.
  transfer: IconTransfer,
  swap: IconArrowsUpDown,

  // The rail's layout picker, which otherwise draws the arrangement it is
  // holding, a single pane draws as one filled square, which reads as a blank
  // rather than as a choice.
  layout: IconLayout,
  widgets: IconLayoutGridAdd,
  // The chart tab's two switches: the drawing rail on its left, the order
  // ticket on its right. Each glyph is the side it opens.
  sideLeft: IconLayoutSidebar,
  sideRight: IconLayoutSidebarRight,
  book: IconStack2,
  // The trades widget, a list of prints, and the funding widget, a rate.
  tape: IconListDetails,
  funding: IconPercentage,

  // The pane header: indicators, the full-screen toggle in both states, and
  // the button that keeps the chart pinned to the live edge.
  ind: IconChartLine,
  full: IconMaximize,
  unfull: IconMinimize,
  follow: IconArrowNarrowRightDashed,

  // The keyboard-shortcuts button.
  info: IconInfoCircle,
  // Two glyphs for one control: an outline to offer the favourite and a solid
  // to confirm it. A single glyph that only changed colour was the state being
  // carried by hue alone, which is the one cue a row already spends on whether
  // the indicator is drawn.
  star: IconStar,
  starOn: IconStarFilled,
}

/**
 * Optical corrections, where a mark drawn to the same box does not read as the
 * same size.
 *
 * The pointer is the one that needs it: it is a closed shape running corner to
 * corner of the grid, where the marks either side of it on the rail are open
 * ones with air in the middle. Drawn at the nominal size it is measurably
 * right and visibly the biggest button in the column.
 */
export const OPTICAL = { cursor: 0.88 }

/**
 * One glyph, at the size the caller draws it.
 *
 * `stroke` is here for the few marks that are too small to inherit the ratio,
 * a 9px close cross at 1.87 is a hairline, and should be left alone
 * otherwise. Where an optical correction shrinks a mark the stroke is widened
 * by the same factor, so the correction changes how big the glyph reads and not
 * how heavy.
 */
export function Icon({ id, size = 18, stroke = STROKE, ...rest }) {
  const C = ICONS[id]
  if (!C) return null
  const k = OPTICAL[id] || 1
  return <C size={size * k} stroke={stroke / k} aria-hidden="true" {...rest} />
}

export default Icon

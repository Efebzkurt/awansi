// One palette shared by the DOM and the canvas renderer, so chart and chrome cannot
// drift apart.
//
// Three of these are the user's own, set from the rail and kept in localStorage: the
// two candle colours and the ground they sit on. Everything that follows from them,
// the candle borders, the muted colours a finished trade is drawn in, the panel shades,
// the green and red the measure tool reads a move in, is derived rather than stored,
// so a colour and the things that belong to it can never end up describing different
// palettes.

import { splitAlpha, withAlpha } from './colour.js'

// The palettes on offer in the rail.
//
// Written in lower case, and every colour that reaches this file is folded to match.
// A colour picker hands back "#66bb6a" and a hex typed by hand may not, and two
// spellings of one green would mean a palette that never recognises itself: the preset
// row would highlight nothing, and a palette back on its defaults would still be
// stored as a change.
//
// Each one carries its exact panel and border shades, because these were picked
// by eye rather than computed and rounding them off to a formula would be losing work.
// A colour the user sets themselves has no such shades to carry, so those are derived,
// see `derive`. The two paths meet at the same field names, and nothing downstream
// can tell which one filled them.
export const PRESETS = [
  {
    // The original: TradingView's Material candles on a blue-black ground, read off
    // the user's own chart so the two show the same bar the same colour.
    id: 'classic',
    name: 'Classic',
    up: '#66bb6a',
    down: '#f7525f',
    bg: '#0e1117',
    upBorder: '#388e3c',
    downBorder: '#b22833',
    panel: '#161a21',
    panel2: '#20262f',
    line: '#272d37',
  },
  {
    // Louder, and neutral rather than blue. Pure red against a green that stays out
    // of its way: the colour you notice first is the one going against you.
    id: 'vivid',
    name: 'Vivid',
    up: '#2fa22f',
    down: '#fe0000',
    bg: '#0f1112',
    upBorder: '#1e7a1e',
    downBorder: '#b00000',
  },
  {
    // No colour at all. Direction is read from the body, light for up, dark for
    // down, which is how a chart was read before screens, and it leaves green and
    // red free to mean only the things you put on the chart yourself.
    //
    // The borders match the bodies exactly, which is where this palette
    // parts company with classic and vivid. There the outline is a darker
    // shade of the fill and is what gives a candle its drawn look. Here the fill
    // IS the reading, light body up, dark body down, and an outline a few
    // steps off it puts a grey rim on an up candle and a light rim on a down one,
    // so at the width most bars are drawn the rim is most of what you see and the
    // two directions converge on the same mid-grey. A solid bar keeps them apart.
    id: 'mono',
    name: 'Mono',
    up: '#e9e9e9',
    down: '#6f6f6f',
    bg: '#000000',
    upBorder: '#e9e9e9',
    downBorder: '#6f6f6f',
  },
  {
    // TradingView's candles as it ships them now, which is the chart most traders
    // have looked at longest: a teal rather than a green, a warmer red, on the
    // blue slate ground and panel shades it draws them on. The bodies are solid,
    // outline and fill one colour, the way it draws them.
    id: 'teal',
    name: 'Teal',
    up: '#089981',
    down: '#f23645',
    bg: '#131722',
    upBorder: '#089981',
    downBorder: '#f23645',
    panel: '#1e222d',
    panel2: '#2a2e39',
    line: '#363a45',
  },
  {
    // The Material teal and red charts shipped on for most of the last decade,
    // before the teal above replaced it, on the same slate ground. Still the pair
    // a great many saved layouts and screenshots are in.
    id: 'material',
    name: 'Material',
    up: '#26a69a',
    down: '#ef5350',
    bg: '#131722',
    upBorder: '#26a69a',
    downBorder: '#ef5350',
    panel: '#1e222d',
    panel2: '#2a2e39',
    line: '#363a45',
  },
  {
    // Blue up and orange down, for a reader who cannot tell green from red, which
    // is one man in twelve. The pair stays apart under every common kind of colour
    // blindness, and it reads as up and down to everybody else too.
    id: 'blue',
    name: 'Blue',
    up: '#2196f3',
    down: '#ff9800',
    bg: '#0f1216',
    upBorder: '#1976d2',
    downBorder: '#e65100',
  },
]

// Every other theme, behind Browse themes in the theme panel.
//
// Taken from chartthemes.com, the candles, their outlines and the ground,
// with a few names changed. Their wicks are not carried: a wick here is drawn
// in its candle's outline. Half of them are on a light ground, which is what
// `isLight` and the shades in `derived` are for.
//
// Written as [name, up, down, ground, up outline, down outline].
const LIBRARY_ROWS = [
  ['Limit Up', '#b0b0b0', '#5a5a5a', '#121212', '#d0d0d0', '#3f3f3f'],
  ['Hawks and Doves', '#4d4d4d', '#a9a9a9', '#ffffff', '#3d3d3d', '#7a7a7a'],
  ['TP Slapped', '#1abc9c', '#e74c3c', '#ecf0f1', '#16a085', '#c0392b'],
  ['Risk Free Runner', '#e0ffff', '#4682b4', '#141414', '#c0d9d9', '#3b6a93'],
  ['London Volume', '#00b54c', '#e12020', '#0c0d10', '#66bb6a', '#f7525f'],
  ['Caffeinated', '#d0b8a8', '#8d493a', '#f8ede3', '#8d493a', '#8d493a'],
  ['Whipsaw', '#9370db', '#8b008b', '#e6e6fa', '#7a60bf', '#78007a'],
  ['Liquidity Grab', '#b0e0e6', '#1e90ff', '#101010', '#9cc5c5', '#1a7acc'],
  ['Margin Call', '#d2691e', '#b22222', '#fff5ee', '#ba5e1a', '#9e1e1e'],
  ['Amber Terminal', '#ff8f40', '#bbb9b2', '#0e1017', '#ff8f40', '#bbb9b2'],
  ['Green Week', '#32cd32', '#ff6347', '#f5fffa', '#28a028', '#cc503a'],
  ['Funded', '#556b2f', '#6b8e23', '#f5f5dc', '#4b5e29', '#5a7b1f'],
  ['Tip From a Dip', '#2f4f4f', '#a9a9a9', '#f0f0f0', '#3e5f5f', '#909090'],
  ['Midnight Rally', '#d3d3d3', '#a9a9a9', '#000000', '#bebebe', '#8c8c8c'],
  ['XAU', '#daa520', '#b8860b', '#e5e3df', '#b8860b', '#8b6508'],
  ['Fry Cook', '#f1c40f', '#e74c3c', '#fdfefe', '#d4ac0d', '#b03a2e'],
  ['Love for the Game', '#ffb6c1', '#ff69b4', '#fff0f5', '#e69a9a', '#cc5a7f'],
  ['New York Volume', '#00fa9a', '#ff4500', '#000000', '#00d486', '#cc3700'],
  ['Withdrawal Request', '#32cd32', '#ff6347', '#fafad2', '#28a028', '#cc503a'],
  ['Month End', '#d8d8e8', '#a0a8d0', '#00001a', '#c8c8d8', '#8088b0'],
  ['Blood in the Water', '#d3b3b3', '#b28282', '#1a0a0a', '#c0a8a8', '#907070'],
  ['Underwater', '#e0e0e0', '#1e90ff', '#00001a', '#d8d8d8', '#176acc'],
  ['Intraday', '#4d4d4d', '#a9a9a9', '#f5f5f5', '#3d3d3d', '#8a8a8a'],
  ['Compound Interest', '#50c878', '#006400', '#fffafa', '#45a46a', '#004b00'],
  ['Double Espresso', '#d2b48c', '#a0522d', '#fff8e7', '#c19a6b', '#8b4513'],
  ['Money Printer', '#b0c4b1', '#82b382', '#001a00', '#dcdcdc', '#006666'],
  ['Short Squeeze', '#ff7f50', '#ff4500', '#fff5ee', '#e66a46', '#cc3700'],
  ['Bid and Ask', '#4682b4', '#ff6347', '#f0ffff', '#4169e1', '#e03d00'],
  ['Red Folder News', '#d4a5a5', '#9b1d20', '#edede9', '#b87b7b', '#5e1d1d'],
  ['Missed by a Pip', '#00bfff', '#ff6347', '#000033', '#009acd', '#e03d00'],
  ['Payout', '#008080', '#2f4f4f', '#1a1a1a', '#5f9ea0', '#2f4f4f'],
  ['Trust the Process', '#808080', '#a9a9a9', '#f5f5f5', '#707070', '#b0b0b0'],
]

export const LIBRARY = LIBRARY_ROWS.map(([name, up, down, bg, upBorder, downBorder]) => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name, up, down, bg, upBorder, downBorder,
}))

// The presets and the library together: what a palette is recognised against.
export const THEMES = [...PRESETS, ...LIBRARY]

// The themes the chart theme panel offers as tiles, by id, in order. The
// reader keeps their own: a theme from Browse themes is added to it, one never used
// is taken off it. Until they change it, the presets.
export const DEFAULT_SHELF = Object.freeze(PRESETS.map((t) => t.id))

const BY_ID = new Map(THEMES.map((t) => [t.id, t]))
export const themeById = (id) => BY_ID.get(id) || null

// A kept shelf, as JSON. Ids no longer on offer are let go, and so is a second
// copy of one. Anything that is not a list reads as the default; an empty list
// is a reader who took every one off, and stays empty.
export function readShelf(s) {
  try {
    const v = typeof s === 'string' ? JSON.parse(s) : s
    if (!Array.isArray(v)) return [...DEFAULT_SHELF]
    return [...new Set(v.filter((id) => typeof id === 'string' && BY_ID.has(id)))]
  } catch { return [...DEFAULT_SHELF] }
}

// The five the user sets from the rail. The panel shades stay derived: they are the
// difference between a background and the chrome sitting on it, and there is no
// reading of a chart that wants those two to disagree.
const FIELDS = ['up', 'down', 'bg', 'upBorder', 'downBorder']

// The five, on their own, because T reads three of them and MARK_DEFAULTS reads
// T. DEFAULTS is these plus the marks and is built below T, where the marks can
// be. Nothing outside this file wants the halves apart.
const CANDLE_DEFAULTS = {
  up: PRESETS[0].up,
  down: PRESETS[0].down,
  bg: PRESETS[0].bg,
  upBorder: PRESETS[0].upBorder,
  downBorder: PRESETS[0].downBorder,
}

export const T = {
  // Near black rather than the blue-grey a charting platform usually ships.
  // Candles are the only saturated thing on screen and the ground they sit on
  // should get out of their way; a lighter ground competes with the wicks,
  // which are one pixel wide and are most of what you are reading.
  //
  // Not pure #000: the panel and line shades have to stay distinguishable from
  // the ground, and against true black they either vanish or read as grey
  // boxes floating on nothing.
  bg: CANDLE_DEFAULTS.bg,
  // Lifted off whatever the ground is, by the amounts these hand-picked shades sit
  // above the default one. A custom background brings its own chrome with it instead
  // of leaving the panels floating in a colour that no longer relates to anything.
  panel: '#161A21',
  // Raised surfaces: hover states, the crosshair's axis tag, floating chrome.
  panel2: '#20262F',
  // The crosshair's tag on the time axis, a step above panel2 so the date
  // under the cursor stands off the axis it sits on. Sunk instead on a light
  // ground, see derived.
  timeTag: '#3A4150',
  line: '#272D37',
  text: '#D1D4DC',
  dim: '#787B86',
  bright: '#EAECEF',
  up: CANDLE_DEFAULTS.up,
  down: CANDLE_DEFAULTS.down,
  // A darker shade of each candle colour, which is what gives a candle its outlined
  // look rather than a flat block. Replaced whenever the colour above it changes.
  upBorder: '#388E3C',
  downBorder: '#B22833',
  // Buy and sell. The book, the ladder, the ticket's two buttons, the entry strip,
  // the tag that says which way a position is. Fixed, and deliberately not the two
  // candle colours above.
  //
  // The candles are the user's to recolour, mono paints them grey, and vivid takes
  // the red to pure. The book is not: a bid is green and an offer is red on every
  // venue that has ever shipped a ladder, and that is a convention the reader arrives
  // with rather than one this terminal gets to set. Following the palette here would
  // mean a mono chart handing back a book with no sides to it, and recolouring the
  // candles quietly restating what a resting order means.
  //
  // The buttons have a blunter reason as well: they are filled, with white text on
  // them, and mono's up is #E9E9E9. "buy / long" was white on white.
  bid: '#66BB6A',
  ask: '#F7525F',
  // The same red again, under its own name, for the things that are not a side of a
  // book: LIVE mode, an error, a button that throws a position away, the eye that
  // says the drawings on the chart are hidden.
  //
  // Two names for one hex looks like a mistake and is the opposite of one. Follow the
  // palette and mono turns the LIVE badge the same mid-grey as everything else in the
  // header, which is a safety light with the bulb taken out. Fold it into `ask` and a
  // later decision about what colour an offer is drags the alarms along with it. They
  // are one colour today because red is what both of them mean.
  alarm: '#F7525F',
  // Liquidation: where the venue takes a position away, and where a planned
  // order would be taken away if it filled.
  //
  // Dark rather than the stop's red, because the two sit a few pixels apart on
  // a leveraged trade and a glance has to know which one it is looking at: the
  // stop is a decision, this is what happens when nothing was decided.
  //
  // Its own token rather than `alarm`, which it used to borrow. `alarm` is also
  // LIVE, every error and the disconnect button, so choosing a liquidation colour
  // recoloured all of those with it.
  liq: '#B71C1C',
  // Lit controls, the timeframe you are on, the pane the ticket points at, a tool in
  // hand, are white rather than a colour.
  //
  // Colour on this screen is not decoration: green and red are direction, blue is the
  // VWAP, purple is the position you hold. A fourth colour spent on chrome would be a
  // fourth thing to learn, and it would compete with the three that are carrying the
  // market. White reads as "this one, here" without claiming to mean anything.
  accent: '#eaecef',
  // The VWAP overlay, read off the user's own TradingView VWAP study rather than
  // picked: blue for the level, then green, olive and teal outward for bands 1, 2
  // and 3. The ordinals are what the reader is actually decoding, and three colours
  // in an arbitrary order decode faster than three shades of one.
  // This blue used to be the live price line, which now follows its own candle
  // instead, so the one blue horizontal on the chart is the VWAP, and nothing has
  // to be told apart from it.
  vwap: '#2962FF',
  band: ['#4CAF50', '#808000', '#089981'],
  // The entry. White and solid, against the green target and the red stop: the two
  // levels are a plan and are coloured by which way they go, the entry is a fact and
  // has no direction to have a colour about.
  entry: '#FFFFFF',
  // The entry once it has actually filled.
  //
  // White is the entry as a price, what you asked for, whether the venue is still
  // waiting at it or you have not sent it yet. This is the entry as a position: money
  // is on, and the level stops being a number you chose and becomes the one every
  // other figure on the screen is measured from. That is worth a colour, and it is the
  // one state of the three a glance must never get wrong.
  //
  // Its own token rather than `vwap`, for the reason `alarm` is not `ask`: a later
  // decision about what colour an average is drawn in must not move the entry with
  // it.
  //
  // The wallet card's purple, #8b5cf6. It was a lighter blue than the VWAP's
  // #2962FF, and two blue horizontals are two lines a glance has to tell apart by
  // shade, on the one level a glance must never get wrong. Purple is not blue, not
  // green and not red, so it cannot be read as the average or as a side, and it is
  // already the colour this product gives to money.
  entryFilled: '#8b5cf6',
  // The crosshair, and nothing but the crosshair.
  //
  // It was drawn in `dim`, which is also every muted figure in this terminal:
  // the separator inside a level's box, the currency after an amount, half the
  // labels in the rail. Setting the crosshair through that token would have
  // repainted all of them, and "the dotted lines that follow my mouse" is one
  // thing a person can point at. Its own token at the shade it already had,
  // the same split, for the same reason, as `alarm` not being `ask`.
  cross: '#787B86',
  // The two inks anything filled is written in.
  //
  // A level's box and its tag on the axis are blocks of the level's own colour,
  // and what goes on top of them cannot be a colour of its own: green wants
  // black on it and a stop's red wants white, and which is which is a property
  // of the colour, not a decision. inkOn picks between these two by luminance.
  //
  // The dark one used to be `bg`, so that dark text on a light tag was the
  // chart's own ground. That reads well until somebody sets a light ground, at
  // which point the rule quietly hands a light tag light text and the price
  // disappears. Black is the ink, and it stays black whatever the ground does.
  inkLight: '#FFFFFF',
  inkDark: '#000000',
  // Finished trades, muted. They are context for the one you are looking at now, and
  // at full strength a few of them drown both the candles and the open position.
  pastUp: 'rgba(102, 187, 106, 0.5)',
  pastDown: 'rgba(247, 82, 95, 0.5)',
  pastEntry: 'rgba(255, 255, 255, 0.45)',
  // Drawings you put on the chart yourself, trend lines, rays, boxes.
  //
  // Grey rather than a colour of their own, for the same reason nothing else in this
  // terminal's chrome is coloured: green and red are direction and blue is the VWAP,
  // and a fourth colour spent on your own lines would compete with the three carrying
  // the market. A drawing does not need a colour to say it came from you, it is the
  // only thing on the chart that is straight and stays where you left it.
  //
  // A shade below the position's pure white, which is the one other neutral line here
  // and the one that must not be mistaken for anything. Selecting a drawing takes it
  // the rest of the way to white, so the thing Delete would remove is the brightest
  // line on screen.
  draw: '#d1d4dc',
  drawSel: '#ffffff',
}

/**
 * The marks: everything the chart draws that is not a candle or the ground.
 *
 * These were constants, on the argument that the palette is three colours and
 * everything else follows from them. That holds for the shades, a border, a
 * panel, a muted past trade all describe something else and must not be able to
 * disagree with it. It does not hold for these. A stop is not a darker anything;
 * it is its own mark with its own meaning, and which red it is drawn in is a
 * reading preference the same way the candles are.
 *
 * Separate from FIELDS because they are a different question and are asked in a
 * different place: the rail sets the chart, this sets the things on it. presetOf
 * still compares FIELDS alone, classic with your own stop colour is still
 * classic, because a preset is a description of the candles and the ground.
 */
export const MARKS = [
  'bid', 'ask', 'entry', 'entryFilled', 'liq', 'cross', 'draw', 'drawSel',
  'inkLight', 'inkDark',
]

// What each mark is before anyone touches it, read out of T while it still holds
// the literal above, derive() has not run at module scope, so these are the
// shipped values and not whatever the last palette left behind. Lower case to
// match what clean() returns, or every mark would differ from its own default and
// setPalette would store the lot.
export const MARK_DEFAULTS = Object.freeze(Object.fromEntries(
  MARKS.map((k) => [k, String(T[k]).toLowerCase()]),
))

export const DEFAULTS = { ...CANDLE_DEFAULTS, ...MARK_DEFAULTS }

// Push the palette into CSS custom properties.
//
// The DOM and the canvas need the same colours, and until now both files
// listed them by hand, theme.js for the renderer, a :root block for the
// stylesheet. Two lists of the same hex codes drift the moment one is edited,
// which is exactly what a theme change is. The stylesheet keeps its :root
// block as a fallback for the first paint; this overwrites it from the one
// definition that the chart also reads.
//
// The ground and the surfaces lifted off it go out under `--chart-` names, and
// the stylesheet maps those onto --bg/--panel/--panel2/--line inside `.grid`
// alone. The palette is a setting for the chart, not for the application: the
// header, the two rails, the dialogs and the tooltips keep the shades in :root
// whatever the candles are doing. Picking a black chart used to take the whole
// window with it, which is a different program rather than a different chart.
//
// Everything else stays global, because everything else is a meaning rather
// than a surface, a rising candle and a positive pnl are the same green, and
// they are not both inside the chart.
export function applyTheme(el = document.documentElement) {
  const vars = {
    ...chartVars(T),
    up: T.up, down: T.down, bid: T.bid, ask: T.ask, alarm: T.alarm,
    vwap: T.vwap,
    // The filled entry's purple, which the profile's profit chart is drawn in
    // too, so a re-coloured position line takes that chart along with it.
    entryFilled: T.entryFilled,
    // The terminal's own inks, whatever ground the chart is on. The chart's
    // go out under `--chart-` names above, for `.grid` to map.
    ...inkVars(DARK_INK),
  }
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(`--${k}`, v)
}

// The words, the lit controls and the ink on a lit block, as CSS variables.
//
// A lit toggle is a wash of the accent rather than a block of it: at full
// strength every one of them reads as loud as the candles. Where it is a block,
// the timeframe you are on, the text on top has to be the other ink, hence
// accentText.
function inkVars(ink, prefix = '') {
  return {
    [`${prefix}text`]: ink.text,
    [`${prefix}dim`]: ink.dim,
    [`${prefix}bright`]: ink.bright,
    [`${prefix}accent`]: ink.accent,
    [`${prefix}accentSoft`]: fade(ink.accent, 0.12),
    [`${prefix}accentEdge`]: fade(ink.accent, 0.42),
    [`${prefix}accentText`]: ink.accentText,
  }
}

/**
 * A chart's ground, the surfaces lifted off it and the inks read on it, as the
 * `--chart-` variables `.grid` maps onto the plain names. Keys without the
 * leading dashes. The window's from T, see applyTheme, and a pane in its own
 * palette from fullPalette, see ChartPane.
 */
export function chartVars(p) {
  return {
    'chart-bg': p.bg,
    'chart-panel': p.panel,
    'chart-panel2': p.panel2,
    'chart-line': p.line,
    ...inkVars(p, 'chart-'),
  }
}

// ---- the settable palette ---------------------------------------------------

const KEY = 'tb.palette.v1'
// Six hex digits, or eight when the colour was given an opacity, see lib/colour.js.
const HEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/

// The three channels, whatever opacity the colour carries.
function rgb(h) {
  const n = parseInt(h.slice(1, 7), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function hex([r, g, b]) {
  const c = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`
}

// Lift a colour toward white by a fraction of the distance. Used on the background:
// the amounts are the ones the hand-picked panel shades sat above the old ground.
function lift(h, t) {
  return hex(rgb(h).map((v) => v + (255 - v) * t))
}

// Darken, for the candle borders. A flat multiply rather than anything cleverer in
// another colour space, the border only has to read as the same colour with the
// light off it, and at these strengths that is all a multiply does.
// The border keeps the opacity of the body it came from: a half-clear candle
// with a solid rim reads as an outline, not a candle.
function darken(h, t) {
  return withAlpha(hex(rgb(h).map((v) => v * t)), splitAlpha(h).alpha)
}

// On top of whatever opacity the colour already has, so a finished trade drawn
// in a see-through green is fainter still rather than suddenly half solid.
function fade(h, a) {
  const [r, g, b] = rgb(h)
  return `rgba(${r}, ${g}, ${b}, ${+(a * splitAlpha(h).alpha).toFixed(3)})`
}

// Toward black by a fraction of the distance, the way lift goes toward white.
// The panel shades on a light ground, see derived.
function sink(h, t) {
  return hex(rgb(h).map((v) => v * (1 - t)))
}

/**
 * Whether a ground is light, so what is drawn on it has to be dark.
 *
 * Brightness by the eye's weights, without the gamma a contrast ratio would
 * use: the question is only which side of the middle a ground is on, and every
 * ground on offer is far to one side of it.
 */
export function isLight(h) {
  const [r, g, b] = rgb(h)
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5
}

// The words and lit controls on a chart: light on a dark ground, the shades
// the terminal has always had, and dark on a light one. Without the second, a
// light theme drew its price scale in a pale grey on white and its lit
// timeframe as a white wash on a white bar.
export const DARK_INK = Object.freeze({
  text: '#d1d4dc', dim: '#787b86', bright: '#eaecef', accent: '#eaecef', accentText: '#0e1117',
})
export const LIGHT_INK = Object.freeze({
  text: '#2a2e39', dim: '#6a6d78', bright: '#131722', accent: '#131722', accentText: '#ffffff',
})

// The marks whose default is white or nearly, and what each one is drawn in
// instead on a light ground while it is still at its default. A colour
// somebody chose is theirs and is drawn as they chose it.
const ON_LIGHT = Object.freeze({ entry: '#131722', draw: '#50535e', drawSel: '#000000' })

/**
 * Everything a palette decides, worked out from the three colours it sets.
 * @param {{up?: string, down?: string, bg?: string}} p
 */
function derived(p) {
  const light = isLight(p.bg)
  // Off a dark ground the panels are lifted toward white; off a light one,
  // sunk toward black, a little further, since a step down from white reads
  // as less than the same step up from black.
  const shade = light ? (t) => sink(p.bg, t * 1.15) : (t) => lift(p.bg, t)
  const mark = (k) => {
    const v = p[k] || MARK_DEFAULTS[k]
    return light && ON_LIGHT[k] && v === MARK_DEFAULTS[k] ? ON_LIGHT[k] : v
  }
  return {
    bg: p.bg,
    panel: p.panel || shade(0.033),
    panel2: p.panel2 || shade(0.075),
    line: p.line || shade(0.104),
    timeTag: light ? sink(p.bg, 0.2) : '#3a4150',
    ...(light ? LIGHT_INK : DARK_INK),

    up: p.up,
    upBorder: p.upBorder || darken(p.up, 0.65),
    pastUp: fade(p.up, 0.5),

    down: p.down,
    downBorder: p.downBorder || darken(p.down, 0.65),
    pastDown: fade(p.down, 0.5),

    // Every mark, set or not. Written on each derive rather than left alone when
    // absent, because T is one object shared by every pane: a chart with its own
    // stop colour would otherwise leave that colour behind on the next chart to
    // paint without one.
    ...Object.fromEntries(MARKS.map((k) => [k, mark(k)])),
  }
}

/** Write a palette into T. */
function derive(p) {
  Object.assign(T, derived(p))
}

/** A palette as it will be drawn: over the defaults, with a preset's own shades. */
export function fullPalette(p) {
  const set = { ...DEFAULTS, ...clean(p) }
  return derived({ ...set, ...presetOf(set) })
}

/**
 * Paint one chart in its own colours.
 *
 * The renderer reads T directly, fifty times, across the candles, the axes,
 * the levels and the tags, because a palette is not a thing to thread through
 * a drawing routine one argument at a time. That was fine while there was one
 * chart's worth of colours in the window. There are now one per pane, so T is
 * swapped for the duration of a pane's paint and put back after it: the paint
 * is synchronous from the first fillRect to the last tag, so nothing else can
 * observe T while it holds another chart's ground.
 *
 * Restored in a finally, because a throw halfway through a paint that left the
 * window's palette behind would recolour every other chart on screen.
 */
export function withPalette(p, fn) {
  if (!p) return fn()
  const before = {}
  const next = fullPalette(p)
  for (const k of Object.keys(next)) before[k] = T[k]
  Object.assign(T, next)
  try {
    return fn()
  } finally {
    Object.assign(T, before)
  }
}

/** The theme a palette is, preset or library, if it is one exactly, borders included. */
export function presetOf(p) {
  return THEMES.find((x) => FIELDS.every((k) => x[k] === p[k])) || null
}

// Marks whose shipped colour has changed, with the colour they used to ship in.
//
// A chart's own colours are saved whole: change the candles on one chart and
// every mark is stored beside them at whatever it showed then. So a saved value
// equal to an old default is that default, stored along with a change to
// something else, and read as a choice it pinned the chart to the old colour
// for good. The position stayed blue on a chart whose candles had once been
// changed, while the chart beside it drew it purple. Dropped, so the chart takes
// the current default like one that never saved anything.
const RETIRED = Object.freeze({ entryFilled: '#4d9fff', alarm: '#f7525f' })

// Anything that is not six hex digits is thrown away rather than repaired. A palette
// is read from storage the user can edit, and a bad value here does not throw, it
// paints the chart in `undefined`, which is invisible rather than broken.
export function clean(p) {
  const out = {}
  for (const k of [...FIELDS, ...MARKS]) {
    if (typeof p?.[k] === 'string' && HEX.test(p[k])) out[k] = p[k].toLowerCase()
  }
  // The ground is the one colour with nothing behind it to show through, and
  // the panel shades are lifted off it, so it is always solid.
  if (out.bg) out.bg = out.bg.slice(0, 7)
  if (out.entryFilled === RETIRED.entryFilled) delete out.entryFilled
  // The Liquidation swatch was stored as `alarm` before liquidation had a mark of
  // its own. A colour somebody chose for it under the old name is kept under the
  // new one, and `alarm` itself is no longer settable. The old default is not a
  // choice, see RETIRED.
  const alarm = typeof p?.alarm === 'string' && HEX.test(p.alarm) ? p.alarm.toLowerCase() : ''
  if (!out.liq && alarm && alarm !== RETIRED.alarm) {
    out.liq = alarm
  }
  return out
}

/** The stored palette, applied. Call once, before the first render. */
export function loadPalette() {
  let saved = {}
  try {
    saved = clean(JSON.parse(localStorage.getItem(KEY) || '{}'))
  } catch {
    /* nothing saved, or something else is using the key */
  }
  const p = { ...DEFAULTS, ...saved }
  derive({ ...p, ...presetOf(p) })
  applyTheme()
  return p
}

/**
 * Apply a palette to the window's chrome without storing it.
 *
 * Which chart is being worked on decides what colour the axes and the panels
 * around it are, and clicking from one pane to another is not a decision about
 * what a new pane should start from, so this writes T and the CSS variables
 * and touches nothing on disk.
 */
export function applyPalette(p) {
  const set = { ...DEFAULTS, ...clean(p) }
  derive({ ...set, ...presetOf(set) })
  applyTheme()
}

/** Apply and store a change. Returns the whole palette, not just the patch. */
export function setPalette(patch) {
  const p = { ...DEFAULTS, ...clean(patch) }
  // Landing exactly on a preset, by picking it, or by dialling your way back to it
  // one colour at a time, gets that preset's hand-picked shades rather than the
  // formula's approximation of them.
  derive({ ...p, ...presetOf(p) })
  applyTheme()
  try {
    // Only what differs from the defaults, so a later change to the defaults reaches
    // anyone who never touched the colours.
    const diff = Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== DEFAULTS[k]))
    if (Object.keys(diff).length) localStorage.setItem(KEY, JSON.stringify(diff))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode; the palette lasts as long as the page does */
  }
  return p
}

// What the canvas has to repaint for. The chart's paint runs off a dependency list,
// and T is a mutable object that the list cannot see into.
export function paletteKey(p) {
  return [...FIELDS, ...MARKS].map((k) => p[k]).join('|')
}

// Colour a candle by its close against its own open, the way TradingView draws
// one by default: green at or above the open, red below it.
//
// It was coloured against the previous close, TradingView's "bar colours based on
// previous close" option. That drew a candle green with the price under its own
// open whenever the price was still above the last close, and the body then ran
// from the price up to the open: a green candle whose bottom edge was the live
// price and moved on every tick, where a green candle's bottom is read as its open.
export function candleUp(bars, i) {
  return bars.close[i] >= bars.open[i]
}

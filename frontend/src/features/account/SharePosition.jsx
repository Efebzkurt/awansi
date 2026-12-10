import { useEffect, useRef, useState } from 'react'
import Scrim from '../../shared/ui/Scrim.jsx'
import { fmt } from '../../shared/lib/format.js'
import { exact } from '../../shared/lib/decimal.js'
import { baseOf, dexOf, quoteOf, settleOf } from '../../shared/lib/symbol.js'
import { fetchPositionChart } from '../../shared/api/history.js'
import { Icon } from '../../shared/ui/Icons.jsx'
import logo from '../../assets/awansi-logo.png'
import { useEscape } from '../../shared/lib/dismiss.js'

/**
 * A position, as a picture somebody can post.
 *
 * Laid out the way the big exchanges lay theirs out, because that is the
 * shape people scrolling past already read as a trade: the words in a column
 * on the left, a piece of art on the right. Their art is a mascot; this one's
 * is the coin itself, its real logo struck as a coin, lit in its own colour.
 *
 * It carries the return, the money it made or lost, the two prices it was
 * measured between and the day. For a closed position, the price between
 * those two as well: the candles it was held through, drawn as one line from
 * the entry to the exit. An open position has no line, because the venue does
 * not say when it was opened and a line that starts anywhere else is made up.
 *
 * Not which exchange it was done on. The venue is on the row for the trader,
 * who has several and has to know which; on a card that leaves the building
 * it is somebody else's brand riding along on this one's picture.
 *
 * Drawn on a canvas rather than laid out in the page, because the thing being
 * made is a file. The coin's picture comes from the daemon's own icon route,
 * the same origin as the page, so the canvas stays clean enough to export.
 */

// The card's own palette, spelled out rather than read from the terminal's
// tokens: this image gets posted somewhere that has never heard of them, and a
// reader who set their candles to mono should not post a grey card.
const UP = '#19d27a'
const DOWN = '#ff4141'
// The coin's colour when there is no picture, behind the ticker.
const PLAIN = '#7c8cff'
// The coin's colour when its picture has none to give (XRP's grey, Hedera's
// black): steel, since the violet showed as blue rings and a blue glow.
const STEEL = '#9aa0aa'

// The faces as the app loads them (fontsource's variable builds), so any
// weight draws in the real face.
const DISPLAY = '"Plus Jakarta Sans Variable", "Plus Jakarta Sans", "Inter Variable", Inter, system-ui, sans-serif'
const TEXT = '"Inter Variable", Inter, system-ui, sans-serif'

// 16:9, the shape a post's picture is shown at without cropping.
const W = 1200
const H = 675

/**
 * The card for a position that is still open: measured to the mark.
 *
 * The card names the leverage, so its figure is the return on the margin put
 * up (the entry value over the leverage), as every venue's card shows it: a
 * 38% move at 5x printed as 38% beside "5x" reads as a mistake. The row's own
 * percentage (pnlPct, against the notional) stands in when the margin cannot
 * be worked out.
 */
export function openCard(p, pct, dp) {
  const margin = p.leverage > 0 ? (p.qty * p.entry) / p.leverage : 0
  const roi = margin > 0
  return {
    symbol: p.symbol,
    long: p.side === 'buy',
    lev: p.leverage || 0,
    pct: roi ? (p.upnl / margin) * 100 : pct,
    roi,
    pnl: p.upnl,
    quote: quoteOf(p.symbol) || settleOf(),
    entry: p.entry,
    exit: p.mark || p.entry,
    entryText: fmt(p.entry, dp ?? 2),
    exitText: fmt(p.mark || p.entry, dp ?? 2),
    exitLabel: 'MARK PRICE',
    at: Date.now(),
  }
}

/**
 * The card for a position taken back to flat, from its history row: the
 * realised figure against what was closed, at the average entry, the same
 * measure the open row's percentage uses (see pnlPct).
 */
export function closedCard(p, venue, quote) {
  const entry = Number(p.entry_price)
  const notional = entry * Number(p.closed_qty)
  const pnl = Number(p.realized_pnl)
  return {
    symbol: p.symbol,
    long: p.side === 'long',
    lev: 0,
    pct: notional > 0 ? (pnl / notional) * 100 : NaN,
    pnl,
    quote: quote || quoteOf(p.symbol) || settleOf(),
    entry,
    exit: Number(p.close_price),
    entryText: exact(p.entry_price),
    exitText: exact(p.close_price),
    exitLabel: 'EXIT PRICE',
    at: p.closed_ms,
    chart: { venue: p.venue || venue, symbol: p.symbol, id: p.id },
  }
}

/**
 * The price from the entry to the exit, from the candles the position was
 * held through, pinned to the two fills at the ends. The first candle counts
 * from its close, since the entry was somewhere inside it, and the last up to
 * its open. Every candle between gives its four prices in the order they most
 * likely came: down to the low first on a candle that rose, up to the high
 * first on one that fell. A trade held for a few candles is then still a walk
 * and not a ruler. Null when there are too few candles to draw a line through.
 */
export function pricePath(chart, card) {
  const bars = (chart?.bars || []).filter((b) =>
    b.t + (chart.step_ms || 0) > chart.opened_ms && b.t < chart.closed_ms)
  if (bars.length < 2) return null
  const inner = bars.slice(1, -1).flatMap((b) => (b.c >= b.o ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c]))
  return [card.entry, bars[0].c, ...inner, bars.at(-1).o, card.exit]
}

// ---- drawing ----

const hexA = (h, a) => {
  const n = parseInt(h.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}
const mix = (h, k, a) => {
  const p = parseInt(h.slice(1), 16)
  const q = parseInt(k.slice(1), 16)
  const c = (s) => Math.round(((p >> s) & 255) * (1 - a) + ((q >> s) & 255) * a)
  return `#${((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0')}`
}
const spacing = (g, v) => { if ('letterSpacing' in g) g.letterSpacing = v }
const disc = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2) }

function glow(g, x, y, r, colour) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r)
  grad.addColorStop(0, colour)
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grad
  g.fillRect(x - r, y - r, 2 * r, 2 * r)
}

/**
 * The colour a coin's logo is mostly, weighted to its saturated pixels so a
 * white letter on a purple disc reads as purple. Null for a grey logo, or one
 * the canvas cannot read.
 */
export function colourOf(img) {
  try {
    const n = 24
    const c = document.createElement('canvas')
    c.width = n
    c.height = n
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0, n, n)
    const d = x.getImageData(0, 0, n, n).data
    let r = 0, gr = 0, b = 0, w = 0
    for (let i = 0; i < d.length; i += 4) {
      const hi = Math.max(d[i], d[i + 1], d[i + 2])
      const lo = Math.min(d[i], d[i + 1], d[i + 2])
      const sat = hi ? (hi - lo) / hi : 0
      const wt = (d[i + 3] / 255) * sat * sat
      r += d[i] * wt; gr += d[i + 1] * wt; b += d[i + 2] * wt; w += wt
    }
    if (w < 8) return null
    const v = (k) => Math.round(k / w)
    return `#${((v(r) << 16) | (v(gr) << 8) | v(b)).toString(16).padStart(6, '0')}`
  } catch {
    return null
  }
}

// The largest size, up to max, at which a line of text fits a width.
function fit(g, text, weight, max, maxW, ls) {
  spacing(g, ls)
  let s = max
  for (; s > 40; s -= 2) {
    g.font = `${weight} ${s}px ${DISPLAY}`
    if (g.measureText(text).width <= maxW) break
  }
  return s
}

/**
 * How a coin's picture is framed, measured from its pixels. The pictures come
 * three ways, whatever coin they are for:
 *
 * - 'disc': the logo on a round badge of its own, which may stop short of the
 *   file's edge (Monero's ends at 84% of the way out, Bitcoin's at the edge).
 * - 'square': a badge with its corners painted (Tron's, Hyperliquid's), so a
 *   round cut lands on the logo itself.
 * - 'bare': the mark alone on a clear ground (Solana's bars, Ethereum's
 *   diamond), reaching as far out as the artist drew it.
 *
 * `reach` is how far out the drawn part goes, as a share of the half width;
 * `bg` the badge's own outer colour (a square's corners, a disc's rim);
 * `lum` how light the drawn part is; `holes` when a disc has its logo cut out
 * of it, so the face shows through as the logo.
 */
export function lookOf(img) {
  try {
    const n = 64
    const c = document.createElement('canvas')
    c.width = n
    c.height = n
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0, n, n)
    const d = x.getImageData(0, 0, n, n).data
    const at = (k, y) => Math.hypot(k - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2)
    let reach = 0, lum = 0, drawn = 0, corners = 0, cornerOn = 0
    const bg = [0, 0, 0]
    for (let y = 0; y < n; y++) {
      for (let k = 0; k < n; k++) {
        const i = (y * n + k) * 4
        const on = d[i + 3] > 128
        const r = at(k, y)
        if (r > 1.05) {
          corners++
          if (on) { cornerOn++; bg[0] += d[i]; bg[1] += d[i + 1]; bg[2] += d[i + 2] }
        }
        if (!on) continue
        reach = Math.max(reach, Math.min(r, 1))
        lum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
        drawn++
      }
    }
    const meta = { reach: reach || 1, lum: drawn ? lum / drawn : 0 }
    if (corners && cornerOn / corners > 0.8) {
      const hex = bg.map((v) => Math.round(v / cornerOn).toString(16).padStart(2, '0')).join('')
      return { kind: 'square', bare: false, bg: `#${hex}`, ...meta }
    }
    // A badge: the band just inside how far it reaches is solid all round.
    let band = 0, bandOn = 0, inner = 0, clear = 0
    const rim = [0, 0, 0]
    for (let y = 0; y < n; y++) {
      for (let k = 0; k < n; k++) {
        const r = at(k, y)
        const i = (y * n + k) * 4
        if (r > meta.reach * 0.82 && r < meta.reach * 0.95) {
          band++
          if (d[i + 3] > 128) { bandOn++; rim[0] += d[i]; rim[1] += d[i + 1]; rim[2] += d[i + 2] }
        } else if (r < meta.reach * 0.75) {
          inner++
          if (d[i + 3] <= 128) clear++
        }
      }
    }
    if (band && bandOn / band > 0.85) {
      const hex = rim.map((v) => Math.round(v / bandOn).toString(16).padStart(2, '0')).join('')
      // A badge with its logo cut out (Zcash's Z) shows the face through it.
      const holes = inner > 0 && clear / inner > 0.05
      return { kind: 'disc', bare: false, holes, bg: `#${hex}`, ...meta }
    }
    return { kind: 'bare', bare: true, ...meta }
  } catch {
    return { kind: 'disc', bare: false, reach: 1, lum: 0 }
  }
}

// How much of the coin a bare logo spans, and how far in a square badge is
// drawn, so every logo sits with the same room around it.
const BARE_REACH = 0.62
const SQUARE_SCALE = 0.8

/**
 * The size to draw a coin's picture at, as a share of the coin's width: a
 * badge grown or shrunk until its edge is the coin's edge, a bare logo until
 * it spans the same share of every coin, and a square drawn in from the rim
 * on a face of its own corner colour, so the round cut misses the logo.
 */
export function iconFit(look = {}) {
  const reach = Math.max(look.reach || 1, 0.3)
  if (look.kind === 'square') return SQUARE_SCALE
  if (look.kind === 'bare') return BARE_REACH / reach
  return Math.min(1 / reach, 1.6)
}

/**
 * The coin's face, as the two ends of its gradient. A badge sits on a face
 * of its own outer colour, so its soft edge shows nothing else through it (a
 * violet ring round Hedera's black one) and a square drawn in from the rim
 * reads as one badge. Behind a
 * bare logo, or showing through a badge's cut out logo (a Zcash face the
 * colour of its badge hid the Z), the face is what the logo is read against, and the logo's own
 * colour there hides it: Solana's teal bars on a teal face. So the face goes
 * dark behind a logo that is light or middling and pale behind a dark one,
 * still tinted by the coin, for every coin alike.
 */
export function faceOf(hue, look = {}) {
  const seen = look.bare || look.holes
  if (!seen && look.bg) return [look.bg, look.bg]
  if (!seen) return [mix(hue, '#ffffff', 0.35), hue]
  if (look.lum > 0.3) return [mix(hue, '#0b0e18', 0.78), mix(hue, '#05060b', 0.9)]
  return [mix(hue, '#ffffff', 0.88), mix(hue, '#ffffff', 0.72)]
}

/**
 * The colour of the coin's edge, the thickness under its face. Under a
 * square badge it follows the badge (silver under white, dark red under
 * Tron's), unless the badge is near black and its edge would vanish into
 * the ground; the coin's colour otherwise.
 */
export function edgeOf(hue, look = {}) {
  if (look.kind === 'square' && look.bg && lightness(look.bg) > 0.15) return look.bg
  return hue
}

/**
 * The colour of the light behind a coin. A very dark coin colour (Hyperliquid's
 * deep teal) throws a glow nobody can see on the dark ground, so it is lifted
 * toward white first; a bright one is used as it is.
 */
export function glowOf(hue) {
  return lightness(hue) < 0.3 ? mix(hue, '#ffffff', 0.4) : hue
}

function lightness(h) {
  const n = parseInt(h.slice(1), 16)
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
}

/** The coin: its logo struck on a disc with an edge, a rim and a shine. */
function coin(g, cx, cy, R, base, icon, hue, look) {
  const side = icon ? edgeOf(hue, look) : hue
  const edge = mix(side, '#000000', 0.55)
  g.save()
  g.shadowColor = 'rgba(0,0,0,.55)'
  g.shadowBlur = 60
  g.shadowOffsetY = 30
  g.fillStyle = edge
  disc(g, cx + 12, cy + 18, R)
  g.fill()
  g.restore()
  // The thickness, one solid colour: bands in it read as extra rings.
  g.fillStyle = edge
  for (let k = 16; k >= 1; k--) {
    disc(g, cx + k * 0.75, cy + k * 1.1, R)
    g.fill()
  }

  const face = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
  const [lit, shade] = faceOf(hue, icon ? look : undefined)
  face.addColorStop(0, lit)
  face.addColorStop(1, shade)
  g.fillStyle = face
  disc(g, cx, cy, R)
  g.fill()

  g.save()
  disc(g, cx, cy, R)
  g.clip()
  if (icon) {
    const h = R * iconFit(look)
    g.drawImage(icon, cx - h, cy - h, h * 2, h * 2)
  } else {
    // No picture: the ticker, as the rows' lettermark does.
    g.fillStyle = '#ffffff'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    spacing(g, '-1px')
    const t = base.slice(0, 5)
    g.font = `800 ${R * (t.length > 3 ? 0.36 : 0.48)}px ${DISPLAY}`
    g.fillText(t, cx, cy + 4)
  }
  const shine = g.createRadialGradient(cx - R * 0.45, cy - R * 0.5, 0, cx - R * 0.45, cy - R * 0.5, R)
  shine.addColorStop(0, 'rgba(255,255,255,.4)')
  shine.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = shine
  g.fillRect(cx - R, cy - R, R * 2, R * 2)
  g.restore()

  const rim = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
  rim.addColorStop(0, 'rgba(255,255,255,.75)')
  rim.addColorStop(0.5, 'rgba(255,255,255,.12)')
  rim.addColorStop(1, 'rgba(255,255,255,.4)')
  g.strokeStyle = rim
  g.lineWidth = R * 0.06
  disc(g, cx, cy, R * 0.97)
  g.stroke()
}

/** The price walked from the entry to the exit, ending on a lit dot. */
function line(g, pts, box, tint) {
  const n = pts.length - 1
  let lo = Math.min(...pts)
  let hi = Math.max(...pts)
  const pad = (hi - lo) * 0.12 || hi * 0.001 || 1
  lo -= pad
  hi += pad
  const X = (i) => box.x + (i / n) * box.w
  const Y = (v) => box.y + (1 - (v - lo) / (hi - lo)) * box.h

  const top = Math.min(...pts.map(Y))
  const fill = g.createLinearGradient(0, top, 0, box.y + box.h)
  fill.addColorStop(0, hexA(tint, 0.22))
  fill.addColorStop(1, 'rgba(0,0,0,0)')
  g.beginPath()
  g.moveTo(X(0), box.y + box.h)
  pts.forEach((v, i) => g.lineTo(X(i), Y(v)))
  g.lineTo(X(n), box.y + box.h)
  g.closePath()
  g.fillStyle = fill
  g.fill()

  g.save()
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.lineWidth = 3
  g.strokeStyle = tint
  g.shadowColor = hexA(tint, 0.7)
  g.shadowBlur = 18
  g.beginPath()
  pts.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))))
  g.stroke()
  g.restore()

  const [ax, ay, zx, zy] = [X(0), Y(pts[0]), X(n), Y(pts[n])]
  g.fillStyle = '#070910'
  disc(g, ax, ay, 7)
  g.fill()
  g.strokeStyle = '#ffffff'
  g.lineWidth = 3
  g.stroke()
  glow(g, zx, zy, 44, hexA(tint, 0.6))
  g.fillStyle = '#ffffff'
  disc(g, zx, zy, 8)
  g.fill()
  g.fillStyle = tint
  disc(g, zx, zy, 4.5)
  g.fill()
}

// 28 Nov 2026: written as a date, not shouted as a label.
export const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
// A true minus, which sits at the plus sign's width, rather than a hyphen.
const MINUS = '\u2212'
const signedPct = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : MINUS}${fmt(Math.abs(v), 2)}%` : '-')
const signedMoney = (v, unit) => `${v >= 0 ? '+' : MINUS}${fmt(Math.abs(v), 2)} ${unit}`

/**
 * What the coin shows: nothing while its picture is on the way, the picture
 * once it is here, and the ticker only once the picture has failed. Drawing
 * the ticker while waiting showed it for a blink before the logo replaced it,
 * in another colour.
 */
export function coinFace(art = {}) {
  if (art.icon) return 'icon'
  return art.iconDone ? 'ticker' : 'wait'
}

/** The image itself. `art` is what has arrived: the logo, the coin, the line. */
export function draw(canvas, card, art = {}) {
  const g = canvas.getContext('2d')
  const tint = card.pnl >= 0 ? UP : DOWN
  const base = baseOf(card.symbol)
  const hue = art.hue || (art.icon ? STEEL : PLAIN)
  const path = art.path || null

  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
  g.textBaseline = 'alphabetic'
  g.textAlign = 'left'

  const ground = g.createLinearGradient(0, 0, W, H)
  ground.addColorStop(0, '#0e1322')
  ground.addColorStop(1, '#040508')
  g.fillStyle = ground
  g.fillRect(0, 0, W, H)

  // The coin, and the light it throws: rays from behind it in its own colour.
  const cx = 905
  const cy = path ? 262 : 300
  const R = path ? 148 : 165
  const face = coinFace(art)
  // The coin waits for its picture, so it is drawn once and right.
  if (face !== 'wait') {
    const light = glowOf(hue)
    g.save()
    g.globalCompositeOperation = 'lighter'
    const rays = g.createRadialGradient(cx, cy, 0, cx, cy, 760)
    rays.addColorStop(0, hexA(light, 0.24))
    rays.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = rays
    for (let k = 0; k < 14; k++) {
      const a = 0.3 + (k / 14) * Math.PI * 2
      const wv = 0.05 + ((k * 7) % 5) * 0.012
      g.beginPath()
      g.moveTo(cx, cy)
      g.arc(cx, cy, 900, a - wv, a + wv)
      g.closePath()
      g.fill()
    }
    g.restore()
    glow(g, cx, cy, R * 2.4, hexA(light, 0.5))
    coin(g, cx, cy, R, base, art.icon || null, hue, art.look)
  }
  if (path) line(g, path, { x: 640, y: 450, w: 500, h: 110 }, tint)

  // The words, down the left.
  const x = 64
  if (art.logo) {
    const h = 30
    g.drawImage(art.logo, x, 56, (art.logo.width / art.logo.height) * h, h)
  }

  spacing(g, '0px')
  g.fillStyle = '#ffffff'
  g.font = `700 26px ${DISPLAY}`
  const market = `${base}-PERP`
  g.fillText(market, x, 168)
  let tx = x + g.measureText(market).width + 14
  g.fillStyle = 'rgba(255,255,255,.25)'
  g.fillRect(tx, 146, 2, 26)
  tx += 16
  // The direction in its own colour, as every venue writes it, whatever the
  // trade made.
  g.fillStyle = card.long ? UP : DOWN
  g.font = `600 22px ${DISPLAY}`
  g.fillText(`${card.long ? 'Long' : 'Short'}${card.lev > 0 ? ` ${card.lev}x` : ''}`, tx, 167)

  const label = (text, y) => {
    g.fillStyle = 'rgba(255,255,255,.5)'
    g.font = `600 13px ${TEXT}`
    spacing(g, '3px')
    g.fillText(text, x, y)
    spacing(g, '0px')
  }

  // ROI when the card names the leverage and measures against the margin;
  // PNL when it is the move on the position's full value.
  label(card.roi ? 'ROI' : 'PNL', 232)
  const pct = signedPct(card.pct)
  const s = fit(g, pct, 800, 128, 520, '-3px')
  g.fillStyle = tint
  g.fillText(pct, x - 4, 248 + s * 0.74)

  g.fillStyle = '#ffffff'
  g.font = `700 34px ${DISPLAY}`
  spacing(g, '0px')
  g.fillText(signedMoney(card.pnl, card.quote), x, 248 + s * 0.74 + 50)

  const price = (name, value, px) => {
    g.fillStyle = 'rgba(255,255,255,.55)'
    g.font = `600 12px ${TEXT}`
    spacing(g, '3px')
    g.fillText(name, px, 508)
    g.fillStyle = '#ffffff'
    g.font = `600 24px ${DISPLAY}`
    spacing(g, '0px')
    g.fillText(value, px, 540)
    return g.measureText(value).width
  }
  const ew = price('ENTRY PRICE', card.entryText, x)
  price(card.exitLabel, card.exitText, x + Math.max(226, ew + 56))

  // The foot: the day.
  g.fillStyle = 'rgba(255,255,255,.045)'
  g.fillRect(0, H - 64, W, 64)
  g.fillStyle = 'rgba(255,255,255,.08)'
  g.fillRect(0, H - 64, W, 1)
  g.fillStyle = 'rgba(255,255,255,.6)'
  g.font = `600 14px ${TEXT}`
  spacing(g, '0.5px')
  g.fillText(day(card.at), x, H - 26)
  spacing(g, '0px')
  return canvas
}

/** An image, or null once it has failed. */
function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function iconUrl(symbol) {
  const dex = dexOf(symbol)
  return `/api/coin-icon/${encodeURIComponent(baseOf(symbol))}${dex ? `?dex=${encodeURIComponent(dex)}` : ''}`
}

// Each coin's picture and colour once it has been fetched, so a second card
// for the same coin opens with its coin already on it.
const icons = new Map()

/**
 * The card, over the desk.
 *
 * Drawn at once with what is to hand and again as each piece lands: the
 * logo, the coin's picture, the candles, the display face. A card that
 * appears a beat after the click reads as a slow app.
 *
 * Copy first and save second: the thing people do with this is paste it, and a
 * file in a downloads folder is a step on the way to pasting it. The save is
 * there for the browsers whose clipboard will not take an image.
 */
export default function SharePosition({ card, onClose }) {
  const canvasRef = useRef(null)
  const [said, setSaid] = useState('')
  const [art, setArt] = useState(() => icons.get(iconUrl(card.symbol)) || {})

  useEscape(onClose)

  useEffect(() => {
    let live = true
    const add = (part) => { if (live) setArt((a) => ({ ...a, ...part })) }
    loadImage(logo).then((img) => img && add({ logo: img }))
    const url = iconUrl(card.symbol)
    if (!icons.has(url)) {
      loadImage(url).then((img) => {
        const got = img ? { icon: img, hue: colourOf(img), look: lookOf(img), iconDone: true } : { iconDone: true }
        icons.set(url, got)
        add(got)
      })
    }
    if (card.chart) {
      fetchPositionChart(card.chart)
        .then((c) => add({ path: pricePath(c, card) }))
        .catch(() => {})
    }
    // The faces are web fonts, and a canvas drawn before they load is drawn in
    // the fallback. A canvas does not ask for a face the way the page does, so
    // ask for both here.
    if (document.fonts?.load) {
      Promise.all(['700 26px "Plus Jakarta Sans Variable"', '800 64px "Plus Jakarta Sans Variable"', '600 13px "Inter Variable"']
        .map((f) => document.fonts.load(f)))
        .catch(() => {})
        .then(() => add({ fonts: true }))
    }
    return () => { live = false }
  }, [card])

  useEffect(() => {
    if (canvasRef.current) draw(canvasRef.current, card, art)
  }, [card, art])

  const copy = async () => {
    try {
      const blob = await new Promise((r) => canvasRef.current.toBlob(r, 'image/png'))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setSaid('Copied')
    } catch {
      // Firefox writes text to the clipboard and images nowhere, and a page
      // served over plain http has no clipboard at all. Neither is worth an
      // error dialog when the file is one button to the right.
      setSaid('Use save instead')
    }
    setTimeout(() => setSaid(''), 1800)
  }

  const save = () => {
    const a = document.createElement('a')
    a.download = `${baseOf(card.symbol)}-${card.pnl >= 0 ? 'up' : 'down'}.png`
    a.href = canvasRef.current.toDataURL('image/png')
    a.click()
  }

  const market = baseOf(card.symbol)
  return (
    <Scrim onClose={onClose} align="center" tone="deep">
      <div className="share-card skin" role="dialog" aria-label={`Share this ${market} position`}>
        <canvas ref={canvasRef} width={W} height={H} className="share-canvas" />
        <div className="share-act">
          <div className="share-btns">
            <button className="share-go" onClick={copy}>{said || 'Copy image'}</button>
            <button className="share-alt" onClick={save}>Save</button>
            <button className="share-alt" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </Scrim>
  )
}

/**
 * The button that opens it: on a position row as the icon alone, beside the
 * return; in an opened history row with its word, where there is room.
 */
export function ShareButton({ onClick, symbol, tipFor, busy, label = '' }) {
  return (
    <button
      type="button"
      className={`pos-share-go ${label ? 'with-label' : ''}`}
      disabled={busy}
      onClick={onClick}
      aria-label={label ? undefined : `Share this ${symbol} position`}
      {...(!label ? (tipFor?.('Share this position') || {}) : {})}
    >
      <Icon id="share" size={12} />
      {label}
    </button>
  )
}

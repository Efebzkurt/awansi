// The desk video: the real terminal, built up by a pointer, recorded.
//
//   node motion/desk.mjs out.mp4              the video
//   node motion/desk.mjs out.mp4 --frames d   and keep the frames in d
//
// Unlike render.mjs, nothing here is staged frame by frame. This opens the
// terminal itself in headless Chrome at ?as=studio&market=real, the dev
// server's made-up account (see features/studio/studio.js) with no chart taken
// over: the market is the real one, books and trades and all, orders
// are answered in the browser, and nothing with a token goes anywhere. A fresh
// profile is used, so the desk it builds is not the one in anybody's browser.
//
// The pointer is real input (CDP Input events), so every press goes through
// the same handlers a hand would. A drawn arrow follows it, since headless
// Chrome draws none. The page is filmed with the DevTools screencast, which
// sends a frame whenever the page paints; each frame keeps its time, and the
// frames are laid out at those times at 60 a second by ffmpeg, with a soft
// click under every press.
//
// Run from frontend/ with the dev server up (./deploy/up.sh) and ffmpeg on the
// PATH or named by FFMPEG.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const ORIGIN = process.env.MOTION_ORIGIN || 'http://localhost:5175'
const W = 1920
const H = 1080
const FFMPEG = process.env.FFMPEG || 'ffmpeg'

const argv = process.argv.slice(2)
const framesAt = argv.indexOf('--frames')
const KEEP = framesAt >= 0 ? argv.splice(framesAt, 2)[1] : null
const OUT = argv[0]
if (!OUT) {
  console.error('usage: node motion/desk.mjs out.mp4 [--frames dir]')
  process.exit(1)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2)

// ---- the browser ---------------------------------------------------------------

const CHROMES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].filter(Boolean)

const chromePath = CHROMES.find((p) => fs.existsSync(p))
if (!chromePath) throw new Error('no Chrome found; set CHROME to its path')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'awansi-desk-'))
const proc = spawn(chromePath, [
  '--headless=new', '--hide-scrollbars', '--remote-debugging-port=0',
  '--force-device-scale-factor=1', `--user-data-dir=${profile}`, `--window-size=${W},${H}`,
  `--screen-info={${W}x${H}}`, 'about:blank',
])
const wsUrl = await new Promise((resolve, reject) => {
  let err = ''
  proc.stderr.on('data', (d) => {
    err += d
    const m = err.match(/DevTools listening on (ws:\/\/\S+)/)
    if (m) resolve(m[1])
  })
  proc.on('exit', () => reject(new Error(`Chrome exited:\n${err}`)))
})
const ws = new WebSocket(wsUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const waiting = new Map()
const frames = []
let filming = false
let sessionId = null
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data)
  if (msg.method === 'Page.screencastFrame') {
    const { data, metadata, sessionId: sid } = msg.params
    if (filming) frames.push({ t: metadata.timestamp, data })
    ws.send(JSON.stringify({ id: ++seq, method: 'Page.screencastFrameAck', params: { sessionId: sid }, sessionId }))
    return
  }
  const w = waiting.get(msg.id)
  if (!w) return
  waiting.delete(msg.id)
  if (msg.error) w.reject(new Error(msg.error.message))
  else w.resolve(msg.result)
})
const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
  const n = ++seq
  waiting.set(n, { resolve, reject })
  ws.send(JSON.stringify({ id: n, method, params, sessionId: sid }))
})
const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
;({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }))
const s = (m, p) => send(m, p, sessionId)
// The screen as big as the window: full screen otherwise drops to the
// headless default of 800 by 600.
await s('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false, screenWidth: W, screenHeight: H })
await s('Page.enable')

async function js(expression) {
  const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}

// ---- in the page: finding controls, and the arrow ------------------------------

// Installed on every load. __box finds the centre of a control from a spec:
// { sel, text, exact, idx, within } where `within` is a selector whose visible
// match (number `in`, default 0) the search is kept inside.
const PAGE = `(() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  window.__box = (q) => {
    let roots = [document]
    if (q.within) roots = [[...document.querySelectorAll(q.within)].filter(shown)[q.in || 0]].filter(Boolean)
    const all = roots.flatMap((r) => [...r.querySelectorAll(q.sel)]).filter(shown).filter((e) => {
      if (q.text == null) return true
      const t = e.textContent.trim()
      return q.exact ? t === q.text : t.includes(q.text)
    })
    const e = all[q.idx || 0]
    if (!e) return null
    const r = e.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width, h: r.height }
  }
  // A pane's own scale: where a price is drawn, in page pixels, and the price
  // it is at now. Read off the chart's props through React's fiber, since the
  // axis is painted on a canvas.
  window.__scale = (paneIdx, prices) => {
    const pane = [...document.querySelectorAll('.pane')].filter(shown)[paneIdx]
    if (!pane) return null
    const k = Object.keys(pane).find((k) => k.startsWith('__reactFiber'))
    const root = pane[k]
    const stack = [root.child]
    let props = null
    while (stack.length) {
      const f = stack.pop()
      if (!f) continue
      const p = f.memoizedProps
      if (p && typeof p.toY === 'function' && p.plot) { props = p; break }
      if (f.sibling) stack.push(f.sibling)
      if (f.child) stack.push(f.child)
    }
    if (!props) return null
    const c = pane.querySelector('canvas').getBoundingClientRect()
    const last = +pane.querySelector('.pane-px').textContent.replace(/,/g, '')
    return {
      last,
      left: c.left + props.plot.x, top: c.top + props.plot.y, w: props.plot.w, h: props.plot.h,
      ys: (prices || [last]).map((p) => c.top + props.toY(p)),
      priceAt: (y) => props.toPrice(y - c.top),
    }
  }
  const ARROW = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M5 3 L5 21 L9.6 16.8 L12.6 23.4 L15.6 22.1 L12.7 15.6 L19 15.6 Z" fill="#fff" stroke="#0b0d12" stroke-width="1.4" stroke-linejoin="round"/></svg>'
  const put = () => {
    if (document.getElementById('__cur')) return
    const st = document.createElement('style')
    st.textContent = '#__cur{position:fixed;z-index:2147483647;pointer-events:none;left:0;top:0;width:26px;height:26px;transform-origin:5px 3px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.45));opacity:0;transition:opacity .25s}'
      + '.__ring{position:fixed;z-index:2147483646;pointer-events:none;width:34px;height:34px;margin:-17px 0 0 -17px;border:2px solid rgba(255,255,255,.9);border-radius:50%;animation:__ring .45s ease-out forwards}'
      + '@keyframes __ring{from{transform:scale(.4);opacity:.6}to{transform:scale(1.6);opacity:0}}'
    document.documentElement.appendChild(st)
    const c = document.createElement('div')
    c.id = '__cur'
    c.innerHTML = ARROW
    document.documentElement.appendChild(c)
    const at = (x, y) => { c.style.left = (x - 5) + 'px'; c.style.top = (y - 3) + 'px' }
    at(innerWidth / 2, innerHeight / 2)
    addEventListener('mousemove', (e) => at(e.clientX, e.clientY), true)
    addEventListener('mousedown', (e) => {
      c.style.transform = 'scale(.86)'
      const r = document.createElement('div')
      r.className = '__ring'
      r.style.left = e.clientX + 'px'
      r.style.top = e.clientY + 'px'
      document.documentElement.appendChild(r)
      setTimeout(() => r.remove(), 500)
    }, true)
    addEventListener('mouseup', () => { c.style.transform = '' }, true)
    window.__cursor = (on) => { c.style.opacity = on ? '1' : '0' }
  }
  if (document.documentElement) put()
  else addEventListener('DOMContentLoaded', put)
})()`
await s('Page.addScriptToEvaluateOnNewDocument', { source: PAGE })

// Full screen hands the headless window a screen a little smaller than the
// one it was given, and the screencast films that; set the size again.
const fitScreen = () => s('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false, screenWidth: W, screenHeight: H })

const box = (q) => js(`window.__box(${JSON.stringify(q)})`)
async function wait(q, ms = 15000) {
  const until = Date.now() + ms
  for (;;) {
    const b = await box(q)
    if (b) return b
    if (Date.now() > until) throw new Error(`never found ${JSON.stringify(q)}`)
    await sleep(100)
  }
}
const scale = (pane, prices) => js(`(() => { const s = window.__scale(${pane}, ${JSON.stringify(prices || null)}); return s && { last: s.last, left: s.left, top: s.top, w: s.w, h: s.h, ys: s.ys } })()`)

// ---- the hand ------------------------------------------------------------------

let mouse = { x: W / 2, y: H / 2 }
let t0 = 0
const presses = []
const keys = []
const now = () => Date.now() / 1000 - t0

const mouseEvent = (type, x, y, extra = {}) => s('Input.dispatchMouseEvent', { type, x, y, ...extra })

// Glide to a point, on a slight curve, the way a hand does. `ms` is a guess
// scaled by the distance when not given.
async function move(to, ms) {
  const from = { ...mouse }
  const d = Math.hypot(to.x - from.x, to.y - from.y)
  const dur = ms ?? Math.min(900, 260 + d * 0.55)
  const steps = Math.max(1, Math.round(dur / 16))
  const bend = Math.min(60, d * 0.08)
  const nx = d ? -(to.y - from.y) / d : 0
  const ny = d ? (to.x - from.x) / d : 0
  const started = Date.now()
  for (let i = 1; i <= steps; i++) {
    const k = easeInOut(i / steps)
    const arc = Math.sin(Math.PI * k) * bend
    const x = from.x + (to.x - from.x) * k + nx * arc
    const y = from.y + (to.y - from.y) * k + ny * arc
    await mouseEvent('mouseMoved', x, y)
    const due = started + (i * dur) / steps
    const left = due - Date.now()
    if (left > 0) await sleep(left)
  }
  mouse = { x: to.x, y: to.y }
}

async function press(button = 'left') {
  presses.push(now())
  await mouseEvent('mousePressed', mouse.x, mouse.y, { button, buttons: button === 'left' ? 1 : 2, clickCount: 1 })
  await sleep(80)
  await mouseEvent('mouseReleased', mouse.x, mouse.y, { button, buttons: 0, clickCount: 1 })
}

async function click(target, { button = 'left', ms, dx = 0, dy = 0, after = 350 } = {}) {
  const b = target.sel ? await wait(target) : target
  await move({ x: b.x + dx, y: b.y + dy }, ms)
  await sleep(90)
  await press(button)
  await sleep(after)
}

async function drag(to, ms = 700) {
  presses.push(now())
  await mouseEvent('mousePressed', mouse.x, mouse.y, { button: 'left', buttons: 1, clickCount: 1 })
  await sleep(120)
  const from = { ...mouse }
  const steps = Math.round(ms / 16)
  for (let i = 1; i <= steps; i++) {
    const k = easeInOut(i / steps)
    await mouseEvent('mouseMoved', from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, { button: 'left', buttons: 1 })
    await sleep(16)
  }
  mouse = { ...to }
  await sleep(120)
  await mouseEvent('mouseReleased', mouse.x, mouse.y, { button: 'left', buttons: 0, clickCount: 1 })
}

async function type(text, gap = 85) {
  for (const ch of text) {
    keys.push(now())
    await s('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch })
    await s('Input.dispatchKeyEvent', { type: 'keyUp', key: ch })
    await sleep(gap + Math.round(Math.sin(keys.length * 1.7) * 25))
  }
}

async function backspace(n, gap = 60) {
  for (let i = 0; i < n; i++) {
    keys.push(now())
    await s('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await sleep(gap)
  }
}

async function chord(key, code, vk, modifiers) {
  await s('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers })
  await s('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
}

// Straight to a control with no glide, for setting the desk up off camera.
async function tap(q, button = 'left') {
  const b = await wait(q)
  mouse = { x: b.x, y: b.y }
  await mouseEvent('mouseMoved', b.x, b.y)
  await mouseEvent('mousePressed', b.x, b.y, { button, buttons: 1, clickCount: 1 })
  await mouseEvent('mouseReleased', b.x, b.y, { button, buttons: 0, clickCount: 1 })
  await sleep(450)
}

// ---- the controls --------------------------------------------------------------

const pane = (i) => ({ within: '.pane', in: i })
const C = {
  addWidget: { sel: '.add-widget-btn' },
  card: (name) => ({ sel: '.hub-card', text: name }),
  ticket: { sel: '.wf-ticket' },
  layout: { sel: '[aria-label="Choose layout"]' },
  layoutOpt: (name) => ({ sel: 'button', text: name, exact: true }),
  theme: { sel: '[aria-label="Chart theme"]' },
  themeTarget: (i) => ({ sel: '.cp-target button', idx: i }),
  themeCard: (name) => ({ sel: '.cp-presets .thm-card', text: name }),
  themeSave: { sel: '.cp-actions .dlg-primary' },
  title: (i) => ({ sel: '.title-btn', ...pane(i) }),
  tf: (i) => ({ sel: '.tf-pick', ...pane(i) }),
  ind: (i) => ({ sel: '.tf-ind', ...pane(i) }),
  paneFull: (i) => ({ sel: '.tf-full', ...pane(i) }),
  symRow: (sym) => ({ sel: '.sr-sym', text: sym, exact: true }),
  tfOpt: (label) => ({ sel: 'button, li, [role=option]', text: label, exact: true }),
  indTick: (name) => ({ sel: '.ind-entry', text: name, exact: false }),
  indSearch: { sel: 'input[placeholder="Search"]' },
  dlgClose: { sel: '[aria-label="close"], .dlg-x' },
  chartFull: { sel: '[aria-label="Chart full screen"]' },
  size: { sel: '.wf-ticket input', idx: 1 },
  ctx: (label) => ({ sel: '.ctx-item', text: label, exact: true }),
}

// An indicator's tick box, found by the row's name exactly.
async function indTick(name) {
  const b = await js(`(() => {
    const row = [...document.querySelectorAll('.ind-entry')].find((r) => r.querySelector('.ind-name')?.textContent.trim() === ${JSON.stringify(name)})
    const t = row && row.querySelector('.ind-tick')
    if (!t) return null
    const r = t.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  if (!b) throw new Error(`no indicator ${name}`)
  return b
}

// The TP/SL tick box on the ticket.
async function tpslBox() {
  return js(`(() => {
    const el = [...document.querySelectorAll('.wf-ticket *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'TP/SL')
    const lab = el && (el.closest('label, button') || el)
    const box = lab && lab.querySelector('input, [role=checkbox], .chk, span')
    const r = (box && box !== el ? box : lab).getBoundingClientRect()
    return { x: r.left + Math.min(r.width, 18) / 2 + 1, y: r.top + r.height / 2 }
  })()`)
}

// ---- off camera: the desk the video starts from ------------------------------

async function settle(ms = 2500) { await sleep(ms) }

async function setUp() {
  await s('Page.navigate', { url: `${ORIGIN}/app?as=studio&market=real` })
  await wait(C.addWidget, 30000)
  // A clean desk: the chart and the ticket, no indicators on any chart, the
  // default palettes, and the widths of the desk this video copies.
  await js(`(async () => {
    const { DEFAULT_INDICATORS: D } = await import('/src/features/chart/lib/catalogue.js')
    const off = Object.fromEntries(Object.entries(D).map(([k, v]) => [k, { ...v, on: false }]))
    localStorage.setItem('tb.indicators.panes.v1', JSON.stringify({ 0: off, 1: off, 2: off }))
    localStorage.setItem('tb.dock.v1', JSON.stringify(['chart', 'ticket']))
    localStorage.setItem('tb.palette.panes.v1', '{}')
    localStorage.setItem('tb.side.width.v1', '232')
    localStorage.setItem('tb.trades.width.v1', '220')
    localStorage.setItem('tb.ticket.width.v2', '213')
    localStorage.setItem('tb.group.v1', '0')
    localStorage.setItem('tb.depth.v2', 'dom')
    localStorage.removeItem('awansi.studio.scene')
  })()`)
  await s('Page.reload')
  await sleep(500)
  await wait(C.addWidget, 30000)
  await settle(2500)
  // The studio's own panel, hidden for the take: Alt+Shift+S.
  await chord('S', 'KeyS', 83, 1 | 8)
  await sleep(300)

  // The first chart on the S&P 500, daily.
  await tap(C.title(0)); await tap(C.symRow('SP500USDC')); await settle(1500)
  await tap(C.tf(0)); await tap(C.tfOpt('1d')); await settle(1500)
  // Three S&P charts, put away again: One and Two brings back what Single
  // took away, so on camera the split opens on the same market.
  await tap(C.layout); await tap(C.layoutOpt('One and Two')); await settle(2000)
  await tap(C.title(2)); await tap(C.symRow('SP500USDC')); await settle(1200)
  await tap(C.tf(2)); await tap(C.tfOpt('5m')); await settle(1200)
  await tap(C.layout); await tap(C.layoutOpt('Single')); await settle(1500)
  // Back to the first chart, and the pointer out of the way.
  const p = await box({ sel: '.pane' })
  await mouseEvent('mouseMoved', p.x, p.y)
  mouse = { x: W / 2, y: H / 2 }
  await mouseEvent('mouseMoved', mouse.x, mouse.y)
  await settle(3000)
}

// ---- on camera ---------------------------------------------------------------

async function addWidget(name) {
  await click(C.addWidget, { after: 650 })
  await click(C.card(name), { after: 250 })
  // Rides on the pointer until the click that puts it down, just left of
  // the ticket.
  const t = await box(C.ticket)
  await move({ x: t.l - 40, y: 520 }, 800)
  await sleep(450)
  await press()
  await sleep(900)
}

async function theme(target, name) {
  await click(C.themeTarget(target), { after: 300 })
  await click(C.themeCard(name), { after: 600 })
}

async function indicator(i, searches) {
  await click(C.ind(i), { after: 500 })
  let typed = 0
  for (const [query, name] of searches) {
    if (typed) {
      // The tick took the focus; back into the search box, at its end.
      const q = await box(C.indSearch)
      await click(q, { dx: q.w * 0.35, after: 200 })
      await backspace(typed)
    }
    await type(query)
    typed = query.length
    await sleep(350)
    await click(await indTick(name), { after: 450 })
  }
  await click(C.dlgClose, { after: 700 })
}

async function symbol(i, sym) {
  await click(C.title(i), { after: 450 })
  await type(sym.replace('USDC', ''), 110)
  await sleep(300)
  await click(C.symRow(sym), { after: 1200 })
}

let lastMark = { t: 0, n: 0 }
function mark(label) {
  const t = now()
  const n = frames.length
  console.log(`  ${t.toFixed(1)}s  +${(t - lastMark.t).toFixed(1)}s  ${((n - lastMark.n) / Math.max(0.001, t - lastMark.t)).toFixed(0)} fps  before: ${label}`)
  lastMark = { t, n }
}

async function scene() {
  await js('window.__cursor(true)')
  await sleep(1400)

  mark("The widgets: the book, then th")
  // The widgets: the book, then the trades, each set down left of the ticket.
  await addWidget('Order book')
  await addWidget('Trades')

  mark("Three charts.")
  // Three charts.
  await click(C.layout, { after: 500 })
  await click(C.layoutOpt('One and Two'), { after: 1500 })

  mark("Their colours: Mono on the ran")
  // Their colours: Mono on the range chart, Vivid on the five minute one.
  await click(C.theme, { after: 600 })
  await theme(1, 'Mono')
  await theme(2, 'Vivid')
  await click(C.themeSave, { after: 900 })

  mark("Their indicators.")
  // Their indicators.
  await indicator(0, [['Volume', 'Volume'], ['Prior', 'Prior Day High and Low']])
  await indicator(1, [['VWAP', 'VWAP']])
  await indicator(2, [['RSI', 'Relative Strength Index']])

  mark("The market: Bitcoin on all thr")
  // The market: Bitcoin on all three, the range chart at $100.
  await symbol(0, 'BTCUSDC')
  await symbol(1, 'BTCUSDC')
  await click(C.tf(1), { after: 450 })
  await click(C.tfOpt('$100'), { after: 1500 })
  await symbol(2, 'BTCUSDC')
  mark("The book in bands of $100.")
  // The book in bands of $100.
  await click({ sel: '.wf-book .depth-tabs .pick-btn' }, { after: 450 })
  await click({ sel: '.pick-row', text: '100', exact: true }, { after: 1200 })

  mark("Full screen, then the five min")
  // Full screen, then the five minute chart on its own.
  await click(C.chartFull, { after: 300 })
  await fitScreen()
  await sleep(900)
  await click(C.paneFull(2), { after: 1500 })

  mark("A size on the ticket, and TP/S")
  // A size on the ticket, and TP/SL on.
  await click(C.size, { after: 250 })
  await type('1000')
  await sleep(300)
  await click(await tpslBox(), { after: 700 })

  mark("Right click a little under the")
  // Right click a little under the price, Limit Long.
  const sc = await scale(0)
  const yNow = sc.ys[0]
  const y = Math.min(sc.top + sc.h - 140, yNow + Math.max(70, sc.h * 0.12))
  await click({ x: sc.left + sc.w * 0.62, y }, { button: 'right', after: 700 })
  await click(C.ctx('Limit Long'), { after: 1300 })

  mark("The target and the stop, moved")
  // The target and the stop, moved where they are wanted.
  const tgt = await box({ sel: '.drop-level[aria-label="Remove the target"]' })
  if (tgt) {
    await move({ x: sc.left + sc.w * 0.45, y: tgt.y }, 700)
    await sleep(250)
    await drag({ x: sc.left + sc.w * 0.45, y: tgt.y - 45 }, 650)
    await sleep(500)
  }
  const stp = await box({ sel: '.drop-level[aria-label="Remove the stop"]' })
  if (stp) {
    await move({ x: sc.left + sc.w * 0.5, y: stp.y }, 700)
    await sleep(250)
    await drag({ x: sc.left + sc.w * 0.5, y: stp.y + 25 }, 550)
    await sleep(600)
  }

  mark("And sent, with a right click.")
  // And sent, with a right click.
  await click({ x: sc.left + sc.w * 0.3, y: sc.top + sc.h * 0.3 }, { button: 'right', after: 2600 })
  await move({ x: sc.left + sc.w * 0.8, y: sc.top + sc.h * 0.25 }, 900)
  await sleep(1200)
}

// ---- the sound -------------------------------------------------------------------

const RATE = 48000
function sound(duration) {
  const n = Math.ceil(duration * RATE)
  const L = new Float32Array(n)
  let seed = 7
  const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1 }
  const hit = (t, gain, f, len) => {
    const s0 = Math.round(t * RATE)
    let lp = 0
    for (let i = 0; i < RATE * len; i++) {
      if (s0 + i < 0 || s0 + i >= n) break
      const e = Math.exp(-i / (RATE * len * 0.18))
      lp += 0.5 * (noise() - lp)
      L[s0 + i] += gain * e * (0.6 * lp + 0.4 * Math.sin((2 * Math.PI * f * i) / RATE) * Math.exp(-i / (RATE * 0.006)))
    }
  }
  for (const t of presses) hit(t, 0.5, 2300, 0.035)
  for (const t of keys) hit(t, 0.22, 3400, 0.02)
  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]))
  const norm = peak > 0 ? 0.5 / peak : 1
  const buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.tanh(L[i] * norm) * 32767)
    buf.writeInt16LE(v, 44 + i * 4)
    buf.writeInt16LE(v, 46 + i * 4)
  }
  return buf
}

// ---- run ---------------------------------------------------------------------------

try {
  console.log('setting up the desk')
  await setUp()
  console.log('filming')
  await s('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 })
  await sleep(300)
  filming = true
  t0 = Date.now() / 1000
  await scene()
  mark('end')
  filming = false
  await s('Page.stopScreencast')
} catch (e) {
  filming = false
  const shot = path.join(os.tmpdir(), 'awansi-desk-fail.png')
  try {
    const { data } = await s('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(shot, Buffer.from(data, 'base64'))
    console.error(`failed; the page as it was: ${shot}`)
  } catch { /* the page is gone */ }
  ws.close(); proc.kill()
  throw e
}
ws.close()
proc.kill()

// The frames at their own times. The screencast's clock is the page's; the
// presses were timed on this one, so both are put on the first frame's start.
const dir = KEEP || fs.mkdtempSync(path.join(os.tmpdir(), 'awansi-desk-frames-'))
fs.mkdirSync(dir, { recursive: true })
const first = frames[0].t
const end = frames.at(-1).t + 0.5
const lines = []
frames.forEach((f, i) => {
  const file = path.join(dir, `f${String(i).padStart(5, '0')}.jpg`)
  fs.writeFileSync(file, Buffer.from(f.data, 'base64'))
  const next = i + 1 < frames.length ? frames[i + 1].t : end
  lines.push(`file '${file.replace(/\\/g, '/')}'`, `duration ${(next - f.t).toFixed(4)}`)
})
lines.push(`file '${path.join(dir, `f${String(frames.length - 1).padStart(5, '0')}.jpg`).replace(/\\/g, '/')}'`)
fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n'))
// Presses were timed from t0, which is the moment filming began; the first
// frame came at most a frame after.
const lag = first - t0
for (const a of [presses, keys]) for (let i = 0; i < a.length; i++) a[i] -= lag
const wav = path.join(dir, 'sound.wav')
fs.writeFileSync(wav, sound(end - first))
console.log(`${frames.length} frames over ${(end - first).toFixed(1)}s (${(frames.length / (end - first)).toFixed(1)} a second), lag ${lag.toFixed(3)}s`)

const r = spawnSync(FFMPEG, [
  '-y', '-loglevel', 'error',
  '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'),
  '-i', wav,
  '-vf', `scale=${W}:${H}:flags=lanczos,setsar=1,fps=60,format=yuv420p`,
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '15',
  '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', OUT,
], { stdio: 'inherit' })
if (r.status !== 0) throw new Error(`ffmpeg exited ${r.status}`)
if (!KEEP) fs.rmSync(dir, { recursive: true, force: true })
try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* Chrome still holds it */ }
console.log(OUT)

// The videos, rendered.
//
//   node motion/render.mjs out.mp4                 the video, with its sound
//   node motion/render.mjs out-dir --stills 1.8,5   pictures at those seconds
//   node motion/render.mjs out.mp4 --scene range   another video than themes
//                                                  (range, panic)
//
// Run from frontend/, with the dev server up (./deploy/up.sh) and ffmpeg on
// the PATH or named by FFMPEG. The page is motion.html: it draws whatever
// moment it is asked for and says when the charts have painted it, so this
// asks for every frame in turn, takes its picture and pipes it to ffmpeg.
// The sound is made here, from the cues in src/motion/timeline.js, so a click
// lands on the frame its button goes down.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { easeInOut } from '../src/motion/timeline.js'

// Which video, and the timeline it is drawn from. Themes is the default.
const argv = process.argv.slice(2)
const sceneAt = argv.indexOf('--scene')
const SCENE = sceneAt >= 0 ? argv.splice(sceneAt, 2)[1] : 'themes'
const TIMELINES = {
  themes: '../src/motion/timeline.js',
  range: '../src/motion/range/timeline.js',
  panic: '../src/motion/panic/timeline.js',
}
if (!TIMELINES[SCENE]) throw new Error(`no scene ${SCENE}; one of ${Object.keys(TIMELINES).join(', ')}`)
const { CUES, DURATION, FPS, VIEW, VOICE } = await import(TIMELINES[SCENE])

const ORIGIN = process.env.MOTION_ORIGIN || 'http://localhost:5175'
// The window in CSS pixels and how much it is drawn up: a scene's own VIEW,
// or the desktop's 1920 by 1080.
const W = VIEW?.w || 1920
const H = VIEW?.h || 1080
const SCALE = VIEW?.scale || 1

const CHROMES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].filter(Boolean)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function launch() {
  const chromePath = CHROMES.find((p) => fs.existsSync(p))
  if (!chromePath) throw new Error('no Chrome found; set CHROME to its path')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'awansi-motion-'))
  const proc = spawn(chromePath, [
    '--headless=new', '--hide-scrollbars', '--remote-debugging-port=0',
    `--force-device-scale-factor=${SCALE}`, `--user-data-dir=${profile}`, 'about:blank',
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
  let id = 0
  const waiting = new Map()
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data)
    const w = waiting.get(msg.id)
    if (!w) return
    waiting.delete(msg.id)
    if (msg.error) w.reject(new Error(msg.error.message))
    else w.resolve(msg.result)
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const n = ++id
    waiting.set(n, { resolve, reject })
    ws.send(JSON.stringify({ id: n, method, params, sessionId }))
  })
  const close = () => {
    ws.close()
    proc.kill()
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* Chrome still holds it */ }
  }
  return { send, close }
}

async function openPage(browser) {
  const { send } = browser
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const s = (method, params) => send(method, params, sessionId)
  await s('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false })
  await s('Page.navigate', { url: `${ORIGIN}/motion.html${SCENE === 'themes' ? '' : `?scene=${SCENE}`}` })
  const until = Date.now() + 30000
  for (;;) {
    const { result } = await s('Runtime.evaluate', {
      expression: 'document.body && document.body.dataset.ready === "1" && typeof window.__frame === "function"',
      returnByValue: true,
    })
    if (result.value) break
    if (Date.now() > until) throw new Error('motion.html never got ready')
    await sleep(100)
  }
  const frame = async (t, format = 'jpeg', shoot = true) => {
    const r = await s('Runtime.evaluate', { expression: `window.__frame(${t})`, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`frame ${t}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`)
    if (!shoot) return null
    const { data } = await s('Page.captureScreenshot', format === 'png' ? { format } : { format, quality: 95 })
    return Buffer.from(data, 'base64')
  }
  return frame
}

// ---- the sound ---------------------------------------------------------------

const RATE = 48000

function biquadBandpass(f0, q) {
  // RBJ's cookbook, constant 0 dB peak gain. Coefficients worked out per
  // sample by the caller when the centre moves.
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  return (x, f = f0) => {
    const w = (2 * Math.PI * f) / RATE
    const alpha = Math.sin(w) / (2 * q)
    const a0 = 1 + alpha
    const b0 = alpha / a0, b2 = -alpha / a0
    const a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = x; y2 = y1; y1 = y
    return y
  }
}

// A seeded noise, so two renders sound the same.
let seed = 7
const noise = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return (seed / 4294967296) * 2 - 1
}

// An audio file as mono samples at RATE, through ffmpeg.
function decode(file) {
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', [
    '-loglevel', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-',
  ], { maxBuffer: 1 << 28 })
  if (r.status !== 0) throw new Error(`ffmpeg could not read ${file}: ${r.stderr}`)
  // Copied out, since a Buffer's offset in its pool need not be a multiple of four.
  return new Float32Array(Uint8Array.from(r.stdout).buffer)
}

function makeSound() {
  const n = Math.ceil(DURATION * RATE)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const put = (i, v, pan = 0) => {
    if (i < 0 || i >= n) return
    const a = ((pan + 1) * Math.PI) / 4
    L[i] += v * Math.cos(a)
    R[i] += v * Math.sin(a)
  }
  const at = (t) => Math.round(t * RATE)

  const voices = {
    click(t, { gain = 0.32 } = {}) {
      const s = at(t)
      const bp = biquadBandpass(3800, 1.2)
      for (let i = 0; i < RATE * 0.04; i++) {
        const e = Math.exp(-i / (RATE * 0.004))
        const tone = Math.sin((2 * Math.PI * 2400 * i) / RATE) * Math.exp(-i / (RATE * 0.008))
        put(s + i, gain * (bp(noise()) * 2.2 * e + 0.35 * tone))
      }
    },
    pop(t, { gain = 0.26 } = {}) {
      const s = at(t)
      let ph = 0
      for (let i = 0; i < RATE * 0.12; i++) {
        const k = i / (RATE * 0.12)
        const f = 760 - 360 * Math.min(1, k * 1.6)
        ph += (2 * Math.PI * f) / RATE
        const e = Math.min(1, i / (RATE * 0.003)) * Math.exp(-i / (RATE * 0.03))
        put(s + i, gain * Math.sin(ph) * e)
      }
    },
    chime(t, { gain = 0.2 } = {}) {
      const s = at(t)
      const parts = [[1046.5, 1], [1568, 0.6], [2093, 0.35], [3136, 0.15]]
      for (let i = 0; i < RATE * 1.1; i++) {
        const e = Math.min(1, i / (RATE * 0.004)) * Math.exp(-i / (RATE * 0.28))
        let v = 0
        for (const [f, a] of parts) v += a * Math.sin((2 * Math.PI * f * i) / RATE)
        put(s + i, gain * v * e * 0.6, 0.1 * Math.sin(i / 3000))
      }
    },
    swish(t, { gain = 0.18, len = 0.5 } = {}) {
      const s = at(t)
      const bp = biquadBandpass(1200, 0.9)
      const m = RATE * len
      for (let i = 0; i < m; i++) {
        const k = i / m
        put(s + i, gain * bp(noise(), 700 + 1500 * k) * Math.sin(Math.PI * k) ** 2, -0.3 + 0.6 * k)
      }
    },
    whoosh(t, { len = 0.8, rise = true, gain = 0.8 } = {}) {
      const s = at(t)
      const bpL = biquadBandpass(800, 1.1)
      const bpR = biquadBandpass(800, 1.1)
      const m = RATE * len
      for (let i = 0; i < m; i++) {
        const k = i / m
        const kk = rise ? k : 1 - k
        const f = 250 * (14 ** kk)
        const e = Math.sin(Math.PI * k ** (rise ? 0.8 : 1.25)) ** 2
        const nz = noise()
        L[s + i] += gain * bpL(nz, f) * e
        R[s + i] += gain * bpR(noise() * 0.6 + nz * 0.4, f * 1.05) * e
      }
    },
    tick(t, { step = 0, gain = 0.24 } = {}) {
      const s = at(t)
      const f = 880 * 2 ** (step / 18)
      const pan = step % 2 ? 0.25 : -0.25
      const bp = biquadBandpass(5000, 1.5)
      for (let i = 0; i < RATE * 0.09; i++) {
        const e = Math.min(1, i / (RATE * 0.001)) * Math.exp(-i / (RATE * 0.022))
        const v = Math.sin((2 * Math.PI * f * i) / RATE) + 0.3 * Math.sin((2 * Math.PI * f * 2 * i) / RATE)
        put(s + i, gain * (v * e + bp(noise()) * Math.exp(-i / (RATE * 0.003)) * 1.5), pan)
      }
    },
    // A low hit with nothing pitched over it: a word landing, a card arriving.
    thud(t, { gain = 0.4 } = {}) {
      const s = at(t)
      let ph = 0
      const bp = biquadBandpass(120, 0.8)
      for (let i = 0; i < RATE * 0.35; i++) {
        const f = 62 * (1 - 0.35 * Math.min(1, i / (RATE * 0.12)))
        ph += (2 * Math.PI * f) / RATE
        const e = Math.min(1, i / (RATE * 0.003)) * Math.exp(-i / (RATE * 0.07))
        put(s + i, gain * (Math.sin(ph) * e + bp(noise()) * 0.8 * Math.exp(-i / (RATE * 0.025))))
      }
    },
    // A soft tick of noise, nothing pitched: one bar closing.
    tap(t, { gain = 0.07 } = {}) {
      const s = at(t)
      const bp = biquadBandpass(2200, 1.1)
      for (let i = 0; i < RATE * 0.025; i++) {
        put(s + i, gain * bp(noise()) * 2 * Math.exp(-i / (RATE * 0.004)), (noise() * 0.4))
      }
    },
    impact(t, { gain = 0.38, chime = true } = {}) {
      const s = at(t)
      let ph = 0
      const bp = biquadBandpass(180, 0.7)
      for (let i = 0; i < RATE * 0.9; i++) {
        const k = i / (RATE * 0.9)
        const f = 95 * (1 - 0.5 * Math.min(1, k * 3))
        ph += (2 * Math.PI * f) / RATE
        const e = Math.min(1, i / (RATE * 0.002)) * Math.exp(-i / (RATE * 0.22))
        put(s + i, gain * (Math.sin(ph) * e + bp(noise()) * 1.4 * Math.exp(-i / (RATE * 0.05))))
      }
      if (chime) voices.chime(t + 0.01, { gain: 0.12 })
    },
    sweep(t, { len = 0.85, gain = 0.55 } = {}) {
      // Follows the line: the same easing, panned from left to right.
      const s = at(t)
      const bp = biquadBandpass(900, 1.4)
      const m = Math.round(RATE * len)
      let ph = 0
      for (let i = 0; i < m; i++) {
        const k = i / m
        const x = easeInOut(k)
        const e = Math.sin(Math.PI * k) ** 1.5
        ph += (2 * Math.PI * (420 + 900 * x)) / RATE
        put(s + i, gain * (bp(noise(), 500 + 4200 * x) * 1.4 + 0.06 * Math.sin(ph)) * e, -0.85 + 1.7 * x)
      }
    },
    settle(t, { gain = 0.22 } = {}) {
      const s = at(t)
      for (let i = 0; i < RATE * 0.2; i++) {
        const e = Math.min(1, i / (RATE * 0.002)) * Math.exp(-i / (RATE * 0.05))
        put(s + i, gain * Math.sin((2 * Math.PI * 165 * i) / RATE) * e, 0.7)
      }
      voices.click(t, { gain: 0.12 })
    },
  }

  for (const c of CUES) voices[c.kind](c.t, c)

  // A narrated scene: its effects sit under the voice, and the voice is the
  // clips the timeline names, each from its moment. See motion/voice.
  if (VOICE?.length) {
    for (let i = 0; i < n; i++) { L[i] *= 0.5; R[i] *= 0.5 }
    for (const v of VOICE) {
      const clip = decode(fileURLToPath(new URL(`./voice/${v.file}`, import.meta.url)))
      const s0 = at(v.t)
      const g = v.gain ?? 1
      for (let i = 0; i < clip.length; i++) {
        if (s0 + i >= n) break
        L[s0 + i] += g * clip[i]
        R[s0 + i] += g * clip[i]
      }
    }
  }

  // A little air under it all, so the cuts between sounds are not dead silence.
  const lp = biquadBandpass(400, 0.5)
  for (let i = 0; i < n; i++) {
    const v = lp(noise()) * 0.012
    L[i] += v
    R[i] += v
  }

  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
  const norm = peak > 0 ? 0.85 / peak : 1
  const pcm = Buffer.alloc(44 + n * 4)
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + n * 4, 4); pcm.write('WAVE', 8)
  pcm.write('fmt ', 12); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22)
  pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34)
  pcm.write('data', 36); pcm.writeUInt32LE(n * 4, 40)
  // Fade the last quarter second with the picture.
  const tail = RATE * 0.5
  for (let i = 0; i < n; i++) {
    const f = Math.min(1, (n - i) / tail)
    pcm.writeInt16LE(Math.round(Math.tanh(L[i] * norm) * f * 32767), 44 + i * 4)
    pcm.writeInt16LE(Math.round(Math.tanh(R[i] * norm) * f * 32767), 46 + i * 4)
  }
  return pcm
}

// ---- run ---------------------------------------------------------------------

const [out, flag, list] = argv
if (!out) {
  console.error('usage: node motion/render.mjs out.mp4 | out-dir --stills 1,2.5')
  process.exit(1)
}

const browser = await launch()
try {
  const frame = await openPage(browser)
  if (flag === '--stills') {
    fs.mkdirSync(out, { recursive: true })
    const times = list.split(',').map(Number).sort((a, b) => a - b)
    // From the start, so the panel has been pressed the way the video presses it.
    let k = 0
    for (let i = 0; i <= Math.round(times.at(-1) * FPS); i++) {
      const t = i / FPS
      const want = k < times.length && Math.abs(t - times[k]) < 0.5 / FPS
      const img = await frame(t, 'png', want)
      if (want) {
        const file = path.join(out, `t${times[k].toFixed(2)}.png`)
        fs.writeFileSync(file, img)
        console.log(file)
        k++
      }
    }
  } else {
    const ffmpeg = process.env.FFMPEG || 'ffmpeg'
    const wav = path.join(os.tmpdir(), `awansi-motion-${process.pid}.wav`)
    fs.writeFileSync(wav, makeSound())
    const enc = spawn(ffmpeg, [
      '-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-i', wav,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out,
    ], { stdio: ['pipe', 'inherit', 'inherit'] })
    const done = new Promise((resolve, reject) => enc.on('exit', (c) => (c ? reject(new Error(`ffmpeg exited ${c}`)) : resolve())))
    const total = Math.round(DURATION * FPS)
    const started = Date.now()
    for (let i = 0; i < total; i++) {
      const img = await frame(i / FPS)
      if (!enc.stdin.write(img)) await new Promise((r) => enc.stdin.once('drain', r))
      if (i % 60 === 0) console.log(`frame ${i}/${total}  ${((Date.now() - started) / 1000).toFixed(0)}s`)
    }
    enc.stdin.end()
    await done
    fs.rmSync(wav, { force: true })
    console.log(out)
  }
} finally {
  browser.close()
}

// A narrated video's captions, from what the narrator was given to say.
//
//   node motion/captions.mjs --scene range out     writes out.srt and out.vtt
//
// Run from frontend/, with ffmpeg on the PATH or named by FFMPEG. Nothing is
// transcribed: the words are the scene's lines.json in motion/voice, each cue
// starts where the timeline's VOICE puts its clip and ends where the clip does.
// SRT is what YouTube and X take; VTT is what a <track> on the blog takes.

import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const sceneAt = argv.indexOf('--scene')
const SCENE = sceneAt >= 0 ? argv.splice(sceneAt, 2)[1] : null
const [out] = argv
if (!SCENE || !out) {
  console.error('usage: node motion/captions.mjs --scene range out')
  process.exit(1)
}

const { VOICE } = await import(`../src/motion/${SCENE}/timeline.js`)
if (!VOICE?.length) throw new Error(`scene ${SCENE} has no narrator`)
const voiceDir = new URL(`./voice/${SCENE}/`, import.meta.url)
const lines = JSON.parse(fs.readFileSync(new URL('lines.json', voiceDir), 'utf8'))

// How long a clip plays, from what ffmpeg says of it.
function seconds(file) {
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-hide_banner', '-i', file], { encoding: 'utf8' })
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr)
  if (!m) throw new Error(`no duration for ${file}`)
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

// Two lines at most, broken near the middle at a space, the way captions read.
function wrap(text, max = 42) {
  if (text.length <= max) return text
  const mid = text.length / 2
  let at = -1
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ' ' && (at < 0 || Math.abs(i - mid) < Math.abs(at - mid))) at = i
  }
  return at < 0 ? text : `${text.slice(0, at)}\n${text.slice(at + 1)}`
}

const stamp = (t, sep) => {
  const ms = Math.round(t * 1000)
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`
}

const cues = VOICE.map((v) => {
  const id = v.file.split('/').pop().replace(/\.\w+$/, '')
  if (!lines[id]) throw new Error(`no line for ${id} in lines.json`)
  const file = fileURLToPath(new URL(v.file.split('/').pop(), voiceDir))
  return { from: v.t, to: v.t + seconds(file), text: wrap(lines[id]) }
})

const srt = cues.map((c, i) => `${i + 1}\n${stamp(c.from, ',')} --> ${stamp(c.to, ',')}\n${c.text}\n`).join('\n')
const vtt = `WEBVTT\n\n${cues.map((c) => `${stamp(c.from, '.')} --> ${stamp(c.to, '.')}\n${c.text}\n`).join('\n')}`
fs.writeFileSync(`${out}.srt`, srt)
fs.writeFileSync(`${out}.vtt`, vtt)
console.log(`${out}.srt\n${out}.vtt`)

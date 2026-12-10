import { describe, it, expect } from 'vitest'
import { latestOnly } from '../src/features/account/latestOnly.js'

// A task that answers when told to, and records that it ran.
function gate(log, name, value) {
  let open
  const opened = new Promise((r) => { open = r })
  const task = async () => {
    log.push(name)
    await opened
    if (value instanceof Error) throw value
    return value
  }
  return { task, open }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('latestOnly', () => {
  // Three drags of a stop in a second: the first goes, the second is replaced
  // by the third before it is sent, and only the third follows the first.
  it('sends the first, then only the latest one asked for meanwhile', async () => {
    const q = latestOnly()
    const log = []
    const a = gate(log, 'a', 'A')
    const b = gate(log, 'b', 'B')
    const c = gate(log, 'c', 'C')
    const all = [q.run('m', a.task), q.run('m', b.task), q.run('m', c.task)]
    await tick()
    expect(log).toEqual(['a'])
    expect(q.busy('m')).toBe(true)
    a.open()
    await tick()
    expect(log).toEqual(['a', 'c'])
    c.open()
    expect(await Promise.all(all)).toEqual(['C', 'C', 'C'])
    expect(q.busy('m')).toBe(false)
  })

  it('answers every caller with the last request failing, when it does', async () => {
    const q = latestOnly()
    const log = []
    const a = gate(log, 'a', 'A')
    const b = gate(log, 'b', new Error('refused'))
    const first = q.run('m', a.task)
    const second = q.run('m', b.task)
    a.open()
    await tick()
    b.open()
    await expect(first).rejects.toThrow('refused')
    await expect(second).rejects.toThrow('refused')
  })

  it('keeps markets apart: one never waits behind another', async () => {
    const q = latestOnly()
    const log = []
    const a = gate(log, 'btc', 1)
    const b = gate(log, 'eth', 2)
    const pa = q.run('btc', a.task)
    const pb = q.run('eth', b.task)
    await tick()
    expect(log).toEqual(['btc', 'eth'])
    b.open()
    expect(await pb).toBe(2)
    a.open()
    expect(await pa).toBe(1)
  })
})

// What the corner of the terminal saw, said in words a log can keep.
//
// "Stale 41s" has two sources and they are different faults with different
// fixes: our own socket has gone quiet, which only the browser can measure, or
// the venue feed's age, which the daemon reported and which means its socket to
// the exchange is open and carrying nothing. The badge draws the same three
// words for both, so a terminal that went stale in production and was fixed by
// a refresh leaves no way to tell which of them it was.
//
// This is the decision behind the line that gets sent. One line when an episode
// starts, one when it ends, and nothing in between, because the state it reads
// changes four times a second.

import { describe, expect, it } from 'vitest'
import { reportStale } from '../src/features/market/staleness.js'

const live = {
  online: true,
  silentMs: 0,
  status: { connected: true, stale: false, age_ms: 120 },
  market: 'hyperliquid:BTCUSDT',
  atMs: 1_000_000,
}

describe('reportStale', () => {
  it('says nothing while the terminal is being fed', () => {
    const { episode, note } = reportStale(null, live)
    expect(episode).toBe(null)
    expect(note).toBe(null)
  })

  it('names our own socket when it is the half that has gone quiet', () => {
    const { episode, note } = reportStale(null, { ...live, silentMs: 13_000 })
    expect(episode.reason).toBe('socket')
    expect(note).toBe('went stale: our own socket, quiet 13s')
  })

  it('names the venue feed when our socket is fine and the market is old', () => {
    const { episode, note } = reportStale(null, {
      ...live,
      status: { connected: true, stale: true, age_ms: 47_000, resyncs: 2 },
    })
    expect(episode.reason).toBe('venue')
    expect(note).toBe('went stale: the hyperliquid:BTCUSDT feed, 47s old, its socket still connected')
  })

  it('says the daemon is unreachable when the socket is not open at all', () => {
    const { episode, note } = reportStale(null, { ...live, online: false })
    expect(episode.reason).toBe('offline')
    expect(note).toBe('went stale: no socket to the daemon')
  })

  // The state this reads is rewritten four times a second. One outage is one
  // line, or the evidence is buried under itself.
  it('says nothing more while the same episode runs on', () => {
    const first = reportStale(null, { ...live, silentMs: 13_000 })
    const second = reportStale(first.episode, { ...live, silentMs: 19_000, atMs: 1_006_000 })
    expect(second.note).toBe(null)
    expect(second.episode).toBe(first.episode)
  })

  // Our own socket going quiet outranks whatever it last said about a venue,
  // which is how the badge reads it too, so a venue that turns out to be the
  // fault underneath is worth its own line.
  it('reports a change of fault within one episode', () => {
    const first = reportStale(null, { ...live, silentMs: 13_000 })
    const { episode, note } = reportStale(first.episode, {
      ...live,
      status: { connected: true, stale: true, age_ms: 60_000 },
      atMs: 1_020_000,
    })
    expect(episode.reason).toBe('venue')
    expect(note).toBe('went stale: the hyperliquid:BTCUSDT feed, 60s old, its socket still connected')
  })

  it('reports the recovery, with how long the outage lasted', () => {
    const first = reportStale(null, { ...live, silentMs: 13_000 })
    const { episode, note } = reportStale(first.episode, { ...live, atMs: 1_052_000 })
    expect(episode).toBe(null)
    expect(note).toBe('live again after 52s, it was our own socket')
  })

  // A feed that has taken no frame at all reports its age as a sentinel, an
  // enormous number meaning "no idea". The badge refuses to draw a number off
  // it and this refuses to send one.
  it('does not call an unmeasured age an outage', () => {
    const { episode, note } = reportStale(null, {
      ...live,
      status: { connected: true, stale: true, age_ms: 4611686018427388 },
    })
    expect(episode).toBe(null)
    expect(note).toBe(null)
  })

  // A pane that has just been opened has no status yet, and a terminal with no
  // panes has none either. Neither is an outage.
  it('does not call a market it has no reading for an outage', () => {
    const { episode, note } = reportStale(null, { ...live, status: null, market: '' })
    expect(episode).toBe(null)
    expect(note).toBe(null)
  })
})

// How the profile writes an amount of money, and which way it went.
import { fmt } from '../../shared/lib/format.js'

/** A signed amount of dollars, the way the cards write one: +$1.20, -$0.04. */
export function signedUsd(v) {
  const n = Number(v) || 0
  const sign = n > 0 ? '+' : n < 0 ? '-' : ''
  return `${sign}$${fmt(Math.abs(n), 2)}`
}

/**
 * A signed amount in the fewest characters, for a square too narrow for the
 * cents: +$2.4, +$28, -$181, +$1.2K. A phone's calendar days and weekday
 * columns write their figures this way; the full amount stays in the label.
 */
export function compactUsd(v) {
  const n = Number(v) || 0
  const a = Math.abs(n)
  const sign = n > 0 ? '+' : n < 0 ? '-' : ''
  const body = a >= 1e6 ? `${fmt(a / 1e6, 1)}M`
    : a >= 1000 ? `${fmt(a / 1000, 1)}K`
      : a >= 10 ? fmt(Math.round(a), 0)
        : fmt(a, 1)
  return `${sign}$${body}`
}

/** Green for a gain, red for a loss, and neither for nothing at all. */
export function toneOf(v) {
  return v > 0 ? 'up' : v < 0 ? 'down' : 'dim'
}

/**
 * Which way an amount went, as a triangle in front of it: up and green for a
 * gain, down and red for a loss, nothing for nothing. The amount beside it is
 * written in white, so the colour is said once rather than by every digit.
 * Hidden from a screen reader, which already hears the sign.
 */
export function Trend({ v }) {
  const tone = toneOf(v)
  if (tone === 'dim') return null
  return (
    <svg className={`pnl-trend ${tone}`} viewBox="0 0 10 10" aria-hidden="true">
      <path d={tone === 'up' ? 'M5 1.5 9.5 8.5H0.5Z' : 'M5 8.5 9.5 1.5H0.5Z'} />
    </svg>
  )
}

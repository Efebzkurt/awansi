import { describe, expect, it } from 'vitest'
import { closedCard, coinFace, day, edgeOf, faceOf, glowOf, iconFit, openCard, pricePath } from '../src/features/account/SharePosition.jsx'

// The figures on the share card, and the line drawn from the entry to the exit.

const closed = {
  venue: 'hyperliquid',
  id: '77',
  symbol: 'SOLUSDC',
  side: 'long',
  opened_ms: 1_000_000,
  closed_ms: 1_600_000,
  entry_price: '142.35',
  close_price: '168.9',
  closed_qty: '10',
  realized_pnl: '262.5',
}

describe('closedCard', () => {
  it('measures the realised figure against what was closed, at the entry', () => {
    const c = closedCard(closed, 'hyperliquid', 'USDC')
    expect(c.pct).toBeCloseTo((262.5 / 1423.5) * 100, 6)
    expect(c.pnl).toBe(262.5)
    expect(c.long).toBe(true)
    expect(c.entryText).toBe('142.35')
    expect(c.exitText).toBe('168.9')
    expect(c.exitLabel).toBe('EXIT PRICE')
    expect(c.at).toBe(1_600_000)
    expect(c.chart).toEqual({ venue: 'hyperliquid', symbol: 'SOLUSDC', id: '77' })
  })

  it('says short for a short, and falls back to the settle currency', () => {
    const c = closedCard({ ...closed, side: 'short', symbol: 'SOL' }, 'hyperliquid', '')
    expect(c.long).toBe(false)
    expect(c.quote).toBe('USDC')
  })

  it('has no percentage when nothing was closed', () => {
    expect(closedCard({ ...closed, closed_qty: '0' }, 'hyperliquid', 'USDC').pct).toBeNaN()
  })
})

describe('openCard', () => {
  it('shows the return on the margin, since the card names the leverage', () => {
    // 0.1 BTC from 91,240 at 10x is 912.40 of margin; 788 up on it is 86.37%,
    // not the 0.8% the price moved, which beside "10x" read as a mistake.
    const p = { symbol: 'BTCUSDC', side: 'buy', leverage: 10, qty: 0.1, entry: 91240, mark: 99120, upnl: 788 }
    const c = openCard(p, 0)
    expect(c.roi).toBe(true)
    expect(c.pct).toBeCloseTo((788 / 912.4) * 100, 6)
  })

  it('shows the price move, as PNL, when the margin cannot be worked out', () => {
    // 788 on 0.1 BTC at 91,240, with no leverage to divide by.
    const c = openCard({ symbol: 'BTCUSDC', side: 'buy', leverage: 0, qty: 0.1, entry: 91240, upnl: 788 }, 0)
    expect(c.roi).toBe(false)
    expect(c.pct).toBeCloseTo((788 / 9124) * 100, 6)
  })

  it('measures to the mark and carries the leverage', () => {
    const p = { symbol: 'BTCUSDC', side: 'buy', leverage: 10, qty: 0.1, entry: 91240, mark: 99120, upnl: 1284.6 }
    const c = openCard(p, 0)
    expect(c.long).toBe(true)
    expect(c.lev).toBe(10)
    expect(c.pct).toBeCloseTo((1284.6 / 912.4) * 100, 6)
    expect(c.exitLabel).toBe('MARK PRICE')
    expect(c.chart).toBeUndefined()
  })
})

describe('pricePath', () => {
  const card = { entry: 100, exit: 110 }
  const chart = {
    step_ms: 60_000,
    opened_ms: 120_000,
    closed_ms: 360_000,
    bars: [0, 60_000, 120_000, 180_000, 240_000, 300_000, 360_000, 420_000].map((t, i) => ({ t, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i })),
  }

  it('runs from the entry to the exit through the candles it was held through', () => {
    // Held from 120000 to 360000: the candles opening at 120000 to 300000.
    // The first from its close, the last to its open, the two between whole,
    // low before high since both rose.
    expect(pricePath(chart, card)).toEqual([100, 102.5, 103, 102, 104, 103.5, 104, 103, 105, 104.5, 105, 110])
  })

  it('goes to the high first on a candle that fell', () => {
    const fell = { ...chart, bars: chart.bars.map((b) => ({ ...b, c: b.o - 0.5 })) }
    expect(pricePath(fell, card).slice(2, 6)).toEqual([103, 104, 102, 102.5])
  })

  it('counts the candle the position opened inside', () => {
    const path = pricePath({ ...chart, opened_ms: 150_000 }, card)
    expect(path[0]).toBe(100)
    expect(path.at(-1)).toBe(110)
    expect(path).toHaveLength(12)
  })

  it('draws nothing from fewer than two candles', () => {
    expect(pricePath({ ...chart, opened_ms: 300_000, closed_ms: 320_000 }, card)).toBeNull()
    expect(pricePath(null, card)).toBeNull()
  })
})

describe('coinFace', () => {
  it('waits for the picture rather than showing the ticker first', () => {
    expect(coinFace({})).toBe('wait')
  })

  it('shows the picture once it is here', () => {
    expect(coinFace({ icon: {}, iconDone: true })).toBe('icon')
  })

  it('falls back to the ticker only once the picture has failed', () => {
    expect(coinFace({ iconDone: true })).toBe('ticker')
  })
})

describe('faceOf', () => {
  const teal = '#4ca6cf'
  const lum = (h) => {
    const n = parseInt(h.slice(1), 16)
    return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
  }

  it('keeps the coin colour behind a picture that fills its own disc', () => {
    expect(faceOf(teal, { bare: false, lum: 0.6 })[1]).toBe(teal)
  })

  it('goes dark behind a bare logo that is light, so the logo is not read against its own colour', () => {
    const [a, b] = faceOf(teal, { bare: true, lum: 0.56 })
    expect(lum(a)).toBeLessThan(0.2)
    expect(lum(b)).toBeLessThan(0.2)
  })

  it('goes pale behind a bare logo that is dark', () => {
    const [a, b] = faceOf('#222222', { bare: true, lum: 0.1 })
    expect(lum(a)).toBeGreaterThan(0.7)
    expect(lum(b)).toBeGreaterThan(0.7)
  })
})

describe('iconFit', () => {
  it('grows a badge that stops short of its edge until it fills the coin', () => {
    // Monero's badge ends 84% of the way out, which left a ring of face around it.
    expect(iconFit({ kind: 'disc', reach: 0.84 })).toBeCloseTo(1 / 0.84, 6)
  })

  it('leaves a badge that already reaches its edge as it is', () => {
    expect(iconFit({ kind: 'disc', reach: 1 })).toBe(1)
  })

  it('brings every bare logo to the same span, whatever room the file gave it', () => {
    // Solana's bars reached 93% of the way out and ran into the rim.
    const sol = iconFit({ kind: 'bare', reach: 0.93 }) * 0.93
    const sui = iconFit({ kind: 'bare', reach: 0.71 }) * 0.71
    expect(sol).toBeCloseTo(sui, 6)
    expect(sol).toBeLessThan(0.7)
  })

  it('draws a square badge in from the rim, so the round cut misses its logo', () => {
    expect(iconFit({ kind: 'square', reach: 1 })).toBeLessThan(0.9)
  })
})

describe('faceOf for a square badge', () => {
  it('paints the face the badge corner colour, so the badge and face read as one', () => {
    expect(faceOf('#ea0e2c', { kind: 'square', bg: '#ef0027' })).toEqual(['#ef0027', '#ef0027'])
  })
})

describe('edgeOf', () => {
  it('follows a square badge, silver under white rather than the coin colour', () => {
    expect(edgeOf('#9aa0aa', { kind: 'square', bg: '#ffffff' })).toBe('#ffffff')
  })

  it('keeps the coin colour under a near black square, whose own edge would vanish', () => {
    expect(edgeOf('#12352f', { kind: 'square', bg: '#000000' })).toBe('#12352f')
  })

  it('keeps the coin colour under a round badge', () => {
    expect(edgeOf('#f7941c', { kind: 'disc', bg: '#f7931a' })).toBe('#f7941c')
  })
})

describe('faceOf for a round badge', () => {
  it('paints the face the badge rim colour, so its soft edge shows no other colour', () => {
    expect(faceOf('#9aa0aa', { kind: 'disc', bg: '#000000' })).toEqual(['#000000', '#000000'])
  })
})

describe('faceOf for a badge with its logo cut out', () => {
  it('gives the hole a face that contrasts, not the badge colour that hid the Z', () => {
    const [a] = faceOf('#f4b728', { kind: 'disc', holes: true, bg: '#f4b728', lum: 0.73 })
    expect(a).not.toBe('#f4b728')
    const n = parseInt(a.slice(1), 16)
    expect((0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255).toBeLessThan(0.25)
  })
})

describe('glowOf', () => {
  const lum = (h) => {
    const n = parseInt(h.slice(1), 16)
    return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
  }

  it('lifts a very dark coin colour so its glow shows on the dark ground', () => {
    // Hyperliquid's sampled teal, whose glow could not be seen.
    expect(lum(glowOf('#12352f'))).toBeGreaterThan(0.3)
  })

  it('leaves a bright coin colour as it is', () => {
    expect(glowOf('#f7941c')).toBe('#f7941c')
  })
})

describe('day', () => {
  it('writes the date in ordinary case, not all capitals', () => {
    expect(day(Date.UTC(2026, 10, 28, 12))).toBe('28 Nov 2026')
  })
})

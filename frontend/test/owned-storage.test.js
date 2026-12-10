import { beforeEach, describe, expect, it, vi } from 'vitest'

// The terminal's arrangement in this browser belongs to whoever is here. It
// used to be the browser's: a visitor signed out saw the palettes, the desk
// and the drawings of whoever had last signed in, and the next account to
// sign in started from them and saved them as its own.

async function fresh(seed = {}) {
  localStorage.clear()
  for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v)
  vi.resetModules()
  return import('../src/shared/lib/owned.js')
}

const plain = () => Object.fromEntries(
  Object.keys(localStorage).filter((k) => !k.includes('@')).map((k) => [k, localStorage.getItem(k)]),
)

beforeEach(() => localStorage.clear())

describe('whose arrangement this browser holds', () => {
  it('sets an account\'s aside when it signs out, and gives it back when it returns', async () => {
    const { claimStorage, leaveAccount } = await fresh({
      'tb.owner.v1': 'u:a1', 'tb.palette.v1': '{"up":"#fff"}', 'tb.drawings.v1': '{"BTC":[1]}',
    })
    leaveAccount()
    expect(localStorage.getItem('tb.palette.v1')).toBeNull()
    expect(localStorage.getItem('tb.drawings.v1')).toBeNull()
    expect(localStorage.getItem('tb.owner.v1')).toBe('guest')
    // Nothing is lost: the drawings live nowhere but this browser.
    expect(localStorage.getItem('tb.drawings.v1@u:a1')).toBe('{"BTC":[1]}')

    expect(claimStorage('guest')).toBe(false)
    expect(claimStorage('u:a1')).toBe(true)
    expect(localStorage.getItem('tb.palette.v1')).toBe('{"up":"#fff"}')
    expect(localStorage.getItem('tb.drawings.v1')).toBe('{"BTC":[1]}')
    expect(localStorage.getItem('tb.drawings.v1@u:a1')).toBeNull()
  })

  it('does not hand one account\'s arrangement to the next', async () => {
    const { claimStorage } = await fresh({ 'tb.owner.v1': 'u:a1', 'tb.dock.v1': '["chart","watch"]' })
    expect(claimStorage('u:b2')).toBe(true)
    expect(localStorage.getItem('tb.dock.v1')).toBeNull()
    expect(localStorage.getItem('tb.owner.v1')).toBe('u:b2')
  })

  it('lets a guest who signs in for the first time keep the screen they arranged', async () => {
    const { claimStorage } = await fresh({ 'tb.owner.v1': 'guest', 'tb.palette.v1': 'mine' })
    expect(claimStorage('u:a1')).toBe(false)
    expect(localStorage.getItem('tb.palette.v1')).toBe('mine')
    expect(localStorage.getItem('tb.owner.v1')).toBe('u:a1')
  })

  it('gives a returning account its own screen rather than the guest\'s', async () => {
    const { claimStorage } = await fresh({
      'tb.owner.v1': 'guest', 'tb.palette.v1': 'guest', 'tb.palette.v1@u:a1': 'mine',
    })
    expect(claimStorage('u:a1')).toBe(true)
    expect(localStorage.getItem('tb.palette.v1')).toBe('mine')
    expect(localStorage.getItem('tb.palette.v1@guest')).toBe('guest')
  })

  it('does not load the page again twice in a row', async () => {
    const { reloadOnce } = await fresh()
    sessionStorage.clear()
    const reload = vi.fn()
    const was = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...was, reload } })
    try {
      reloadOnce()
      reloadOnce()
      expect(reload).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: was })
    }
  })

  it('keeps what belongs to the browser rather than to a person', async () => {
    const { claimStorage } = await fresh({
      'tb.owner.v1': 'u:a1', 'tb.me.last.v1': '{"authed":true}', 'tb.leverage-limits.v1': '{"hl":[]}',
      'tb.watchlist.v1:u:a1': '[]', 'awansi.consent': 'yes',
    })
    claimStorage('guest')
    expect(plain()).toMatchObject({
      'tb.me.last.v1': '{"authed":true}', 'tb.leverage-limits.v1': '{"hl":[]}',
      'tb.watchlist.v1:u:a1': '[]', 'awansi.consent': 'yes',
    })
  })

  it('changes nothing for the owner already here', async () => {
    const { claimStorage } = await fresh({ 'tb.owner.v1': 'u:a1', 'tb.palette.v1': 'x' })
    expect(claimStorage('u:a1')).toBe(false)
    expect(claimStorage('')).toBe(false)
    expect(localStorage.getItem('tb.palette.v1')).toBe('x')
  })

  describe('on the first visit since owners were kept', () => {
    it('keeps the arrangement for an account arriving', async () => {
      const { claimStorage } = await fresh({ 'tb.palette.v1': 'x', 'tb.me.last.v1': '{"authed":true}' })
      expect(claimStorage('u:a1')).toBe(false)
      expect(localStorage.getItem('tb.palette.v1')).toBe('x')
    })

    it('keeps a guest\'s own arrangement for the guest', async () => {
      const { claimStorage } = await fresh({ 'tb.palette.v1': 'x', 'tb.me.last.v1': '{"authed":false}' })
      expect(claimStorage('guest')).toBe(false)
      expect(localStorage.getItem('tb.palette.v1')).toBe('x')
    })

    it('takes an account\'s away from a guest, and gives it to the next account to sign in', async () => {
      const { claimStorage } = await fresh({ 'tb.palette.v1': 'x', 'tb.me.last.v1': '{"authed":true}' })
      expect(claimStorage('guest')).toBe(true)
      expect(localStorage.getItem('tb.palette.v1')).toBeNull()
      expect(claimStorage('u:a1')).toBe(true)
      expect(localStorage.getItem('tb.palette.v1')).toBe('x')
      expect(Object.keys(localStorage).some((k) => k.endsWith('@unclaimed'))).toBe(false)
    })
  })
})

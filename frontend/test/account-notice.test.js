import { describe, expect, it } from 'vitest'
import { noticeToast } from '../src/features/account/reduce.js'

describe('a notice from the daemon', () => {
  it('becomes an error toast with its own words', () => {
    expect(noticeToast({
      level: 'error', title: 'Target and Stop Not Placed',
      detail: 'Your HYPEUSDC entry filled, but its target and stop were refused: no',
      symbol: 'HYPEUSDC',
    }, 'Hyperliquid')).toEqual({
      kind: 'error', title: 'Target and Stop Not Placed',
      detail: 'Your HYPEUSDC entry filled, but its target and stop were refused: no',
    })
  })

  it('says where when it has no sentence of its own', () => {
    expect(noticeToast({ level: 'info', title: 'Bracket Placed', symbol: 'HYPEUSDC' }, 'Hyperliquid'))
      .toEqual({ kind: 'note', title: 'Bracket Placed', detail: 'HYPEUSDC on Hyperliquid' })
  })

  it('is nothing when the frame carries nothing', () => {
    expect(noticeToast(null, 'Hyperliquid')).toBe(null)
    expect(noticeToast({ level: 'error' }, 'Hyperliquid')).toBe(null)
  })
})

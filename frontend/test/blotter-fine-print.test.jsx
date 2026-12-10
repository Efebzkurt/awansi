import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import Blotter from '../src/features/account/Blotter.jsx'

/**
 * The line under the positions. It used to end on a link to the terms page,
 * which went when the app became one owner's local terminal: the link was
 * left pointing at a page that no longer exists, and pressing it reloaded the
 * terminal. Nothing under the rows may link to a page the router does not have.
 */
describe('the fine print under the positions', () => {
  afterEach(cleanup)

  it('says the exchange is the record and links to no missing page', () => {
    const { container } = render(
      <Blotter orders={{}} positions={[]} venue="hyperliquid" dpFor={() => 1} />,
    )
    const fine = container.querySelector('.ord-fine')
    expect(fine.textContent).toMatch(/Check your exchange before you rely on it/)
    expect(fine.textContent).not.toMatch(/Terms|liable/)
    expect(fine.querySelectorAll('a[href="/"]')).toHaveLength(0)
  })
})

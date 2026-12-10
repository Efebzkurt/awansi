// Retyping what a level is worth, and the question that asks before the size
// under it changes.

import { useCallback, useState } from 'react'
import { fmt } from '../../../shared/lib/format.js'
import { toLot, sameLot } from '../../ticket/lot.js'

export function useLevelSizing({ hits, position, positionQty, qtyStep, onNotice }) {
  // The caption being retyped: which level, what it says now, and where to put
  // the box over it.
  const [sizing, setSizing] = useState(null)

  /**
   * Open the editor for what a level is worth.
   *
   * Shared by the press on the caption and the double click on the level, which
   * are the same request made two ways: the caption is the figure itself, and
   * the line is what the hand actually goes to. Both land here, so there is one
   * definition of what is being edited and where the box appears.
   */
  // What a typed risk would do to the order, held until it is approved.
  //
  // Retyping a stop's worth does not move the stop: the level stays where it was
  // dragged and the size underneath it changes to make the arithmetic true. That
  // is the point of the gesture and it is also the part nobody expects, because
  // the number being typed is an outcome and the number being changed is the
  // position. So the change is stated before it happens, what the order is
  // now, what it would become, and it happens on a press rather than on an
  // Enter that was aimed at a text box.
  const [resize, setResize] = useState(null)

  const askResize = useCallback((z, money) => {
    if (!position || !(positionQty > 0) || !(position.entry > 0)) return

    // From the entry the typed figure is the order's own worth; from a level it
    // is what that level pays or costs, and the size is what makes that true.
    const raw = z === 'entry'
      ? money / position.entry
      : (() => {
        const level = z === 'sl' ? position.sl : position.tp
        const dist = Math.abs(level - position.entry)
        return dist > 0 ? money / dist : 0
      })()
    // On the venue's own lot step, because that is the order that would exist.
    // Stated unfloored, this dialog promised 0.001909 BTC where the venue held
    // 0.001, and the amendment came back as "no need to modify the order".
    const toQty = toLot(raw, qtyStep)
    if (!(toQty > 0)) {
      onNotice?.(`That is under one lot on this market, which trades in ${fmt(qtyStep, 8)}`)
      return
    }
    if (sameLot(toQty, positionQty, qtyStep)) {
      onNotice?.('That is the size the order already is, once it lands on this '
        + "market's lot step")
      return
    }

    setResize({
      zone: z,
      money,
      // The level's own price, so the question can say it stays where it is.
      level: z === 'sl' ? position.sl : z === 'tp' ? position.tp : 0,
      fromQty: positionQty,
      toQty,
      entry: position.entry,
      // Whether anything leaves the browser when this is answered yes.
      staged: Boolean(position.staged),
    })
  }, [position, positionQty, qtyStep, onNotice])

  const openSizing = useCallback((z) => {
    const h = hits.current[z]
    if (!position || !h || !(positionQty > 0)) return

    // The entry's figure is the order itself rather than an outcome of it: what
    // the whole thing is worth, in the currency the ticket is denominated in.
    // The two levels are the other question, what this trade wins or loses if
    // that price trades, and both end up setting the same size, which is why
    // they share a box.
    if (z === 'entry') {
      if (!(position.entry > 0)) return
      setSizing({
        zone: z, x: h.x, y: h.y, what: 'order',
        value: (positionQty * position.entry).toFixed(2),
      })
      return
    }

    const level = z === 'sl' ? position.sl : position.tp
    if (!(level > 0)) return
    const dir = position.side === 'long' ? 1 : -1
    setSizing({
      zone: z,
      x: h.x,
      y: h.y,
      what: z === 'sl' ? 'stop' : 'target',
      // Signed, the way the caption it stands in for reads. It used to open on
      // a bare "3", which is three of nothing in either direction: the figure
      // being retyped is a loss on the stop and a gain on the target, and a box
      // that drops both facts asks the reader to remember which line they
      // double-clicked. A minus typed back is accepted either way.
      value: ((level - position.entry) * dir * positionQty).toFixed(2),
    })
  }, [position, positionQty, hits])

  return { sizing, setSizing, resize, setResize, askResize, openSizing }
}

// Whether this window is a phone, and the one place that decides it.
//
// The terminal used to refuse a narrow window outright: a chart, a ladder, a
// ticket and a ledger side by side need about a thousand pixels, and below that
// the desk either overlapped itself or stacked into a column nobody could trade
// from. The phone does not get that desk squeezed. It gets its own arrangement,
// one thing on screen at a time behind a tab bar, built from the same parts and
// the same state; see features/phone/PhoneDesk.jsx.
//
// Width decides, not touch. A tablet with a keyboard at 1100px is a fine desk and
// gets the desk; a 700px window is not, touch or no touch. The one exception is a
// phone held sideways, which is wider than 900px and only about 400px tall: no
// desk fits in that height either, so a coarse pointer on a short screen counts
// as a phone too.
//
// While it matches, the document carries data-device="phone". Every phone rule in
// styles/phone/ hangs off that attribute, so none of them can reach the desk, and
// it covers the dialogs that portal out to <body> as well as what renders inside
// the app.

import { createContext, useContext, useEffect, useState } from 'react'

/** The media query a phone answers. Exported for the tests. */
export const PHONE_QUERY = '(max-width: 899px), (pointer: coarse) and (max-height: 520px)'

function matches() {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches
  } catch {
    return false
  }
}

/**
 * Whether the window is a phone, watched rather than read once, so turning a
 * phone or dragging a window across the line swaps the layout without a reload.
 * Also keeps data-device on <html> in step with the answer.
 */
export function usePhoneQuery() {
  // The attribute goes on before the phone's parts render, not after. Set from
  // an effect, it arrived after the children's own layout effects had run, so
  // anything that measured or scrolled itself on mount did it under the desk's
  // rules: the order type wheel was placed at its very top, with no room to
  // turn upwards, on every load that opened straight onto the chart.
  const [phone, setPhone] = useState(() => {
    const m = matches()
    mark(m)
    return m
  })

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined
    const q = window.matchMedia(PHONE_QUERY)
    const read = () => { mark(q.matches); setPhone(q.matches) }
    read()
    q.addEventListener?.('change', read)
    return () => q.removeEventListener?.('change', read)
  }, [])

  useEffect(() => { mark(phone) }, [phone])

  return phone
}

/** Puts data-device on <html>, or takes it off. */
function mark(phone) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (phone) root.dataset.device = 'phone'
  else delete root.dataset.device
}

/**
 * The answer, handed down the tree. Read by the parts that behave differently
 * under a finger, the chart above all, so the desk never pays for a listener it
 * cannot use. False unless an App above says otherwise.
 */
export const PhoneContext = createContext(false)

export function useIsPhone() {
  return useContext(PhoneContext)
}

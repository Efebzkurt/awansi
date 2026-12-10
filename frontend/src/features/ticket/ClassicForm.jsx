import { useEffect, useRef, useState } from 'react'
import Tabs from '../../shared/ui/Tabs.jsx'
import AmountField from '../../shared/ui/AmountField.jsx'
import Checkbox from '../../shared/ui/Checkbox.jsx'

// The order types the form offers.
const TYPES = [
  { id: 'limit', label: 'Limit' },
  { id: 'market', label: 'Market' },
]

// A price as the instrument quotes it, for the box: its own precision, no
// thousands separators, so what is shown is what can be typed back.
const plain = (p, dp) => (Number.isFinite(p) && p > 0 ? p.toFixed(dp) : '')

/**
 * The ticket's classic form: an order the way an exchange's own page takes
 * one. A limit or a market, the margin mode and leverage, a price for the
 * limit, the size, a target and a stop when TP/SL is ticked, and Buy or Sell,
 * which sends.
 *
 * The margin mode, leverage and size are the ticket's, handed in as children.
 * Children may be a function, given the price box and the form's sending end
 * (TP/SL, Buy and Sell) to draw: the ticket draws its margin mode and leverage
 * row, then the price, then the size, then the sending end under the size
 * line, so the settings that shape the order sit at its top and the buttons
 * right under the size they send, over the figures.
 *
 * It sends from the press, through the same gate as the chart's L and M and
 * its order menu: the sign-in, the connection, the size, the margin and the
 * leverage cap are all asked exactly as they are for a click on the chart.
 * See useFire's `direct`.
 *
 * The price starts at the market and follows the chart's market when that
 * changes; once typed into, it is the reader's until the market changes.
 */
export default function ClassicForm({ symbol, price, priceDp = 2, quote = 'USDC', disabled = false, onSend, children }) {
  const [type, setType] = useState('limit')
  const [limit, setLimit] = useState(() => plain(price, priceDp))

  // Whether the reader has typed a price for this market. Until then the box
  // follows the market in as soon as there is one; after, clearing it to
  // retype must not fill it back in under the cursor.
  const typed = useRef(false)
  // A new market starts from its own price, not the last one's.
  useEffect(() => {
    typed.current = false
    setLimit(plain(price, priceDp))
  }, [symbol]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!typed.current && !limit && price > 0) setLimit(plain(price, priceDp))
  }, [price, priceDp, limit])

  // A target and a stop to send with the order, as an exchange's own form
  // takes them: ticked, two boxes; unticked, nothing goes. Prices for one
  // market mean nothing on the next, so a new market empties them.
  const [bracket, setBracket] = useState(false)
  const [tp, setTp] = useState('')
  const [sl, setSl] = useState('')
  useEffect(() => { setTp(''); setSl('') }, [symbol])

  const at = Number(String(limit).replace(/,/g, ''))
  const priceOk = type === 'market' || (Number.isFinite(at) && at > 0)
  const send = (side) => onSend(
    side, type, type === 'limit' ? at : undefined,
    bracket ? { tp: Number(tp) || 0, sl: Number(sl) || 0 } : null,
  )
  const onlyFigures = (set) => (e) => set(e.target.value.replace(/[^0-9.]/g, ''))

  // Drawn as the size box under it is, with the currency after it. A market
  // order has no price, so none is drawn.
  const priceField = type === 'limit' ? (
    <div className="tk-price">
      <label className="micro" htmlFor="tk-limit">Price</label>
      <AmountField
        boxed
        id="tk-limit"
        unit={quote}
        value={limit}
        onChange={(e) => { typed.current = true; setLimit(e.target.value.replace(/[^0-9.]/g, '')) }}
        disabled={disabled}
        /* No red edge on an empty price: Buy and Sell going inactive
           already say there is nothing to send yet. */
        aria-label={`Limit price in ${quote}`}
        placeholder="0.00"
      />
    </div>
  ) : null

  // The target and the stop, then the buttons, the way an exchange's form
  // puts them: under the size, over the figures. Watched against the mark
  // price, like the ones set from the positions table.
  const sending = (
    <>
      <div className="tk-bracket">
        <Checkbox checked={bracket} onChange={setBracket} disabled={disabled}>TP/SL</Checkbox>
        {bracket && (
          <>
            <label className="micro" htmlFor="tk-tp">Take Profit</label>
            <AmountField
              boxed
              id="tk-tp"
              unit={quote}
              value={tp}
              onChange={onlyFigures(setTp)}
              disabled={disabled}
              aria-label={`Take profit price in ${quote}`}
              placeholder="Price"
            />
            <label className="micro" htmlFor="tk-sl">Stop Loss</label>
            <AmountField
              boxed
              id="tk-sl"
              unit={quote}
              value={sl}
              onChange={onlyFigures(setSl)}
              disabled={disabled}
              aria-label={`Stop loss price in ${quote}`}
              placeholder="Price"
            />
          </>
        )}
      </div>
      <div className="tk-sides">
        <button
          type="button"
          className="tk-side tk-buy"
          disabled={disabled || !priceOk}
          onClick={() => send('long')}
        >
          Buy / Long
        </button>
        <button
          type="button"
          className="tk-side tk-sell"
          disabled={disabled || !priceOk}
          onClick={() => send('short')}
        >
          Sell / Short
        </button>
      </div>
    </>
  )

  return (
    <div className="tk-classic">
      {/* The blotter's tabs: two kinds of the same order, read the way
          Positions and Open Orders are read. */}
      <Tabs
        className="tk-type"
        label="Order type"
        value={type}
        onChange={setType}
        options={TYPES}
      />
      {/* The ticket's margin mode, leverage and size, with the price drawn
          where it puts it, under the settings and over the size, and the
          sending end under the size line. */}
      {typeof children === 'function'
        ? children(priceField, sending)
        : <>{priceField}{children}{sending}</>}
    </div>
  )
}

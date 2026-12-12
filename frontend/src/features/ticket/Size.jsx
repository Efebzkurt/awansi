import { useMemo } from 'react'
import { toLot } from './lot.js'
import { fmt } from '../../shared/lib/format.js'
import { exceedsFree } from '../../shared/lib/money.js'
import AmountField from '../../shared/ui/AmountField.jsx'
import SizeLine, { buyingPowerOf } from './SizeLine.jsx'
import Leverage from './Leverage.jsx'

/**
 * How big, and at what leverage. Sits directly under the buy/sell buttons.
 *
 * Size is entered in the market's quote currency, which is how people actually
 * think about it: "put two hundred dollars on this", not "buy 0.00259 BTC". The
 * base amount is derived and shown underneath, because that is what the venue
 * is sent and it has to land on the lot step.
 *
 * The quote currency, and not the dollar, because the two stopped being the
 * same word: which currency a size is typed in is a property of the market on
 * screen. `balance` arrives already narrowed to the line that
 * market margins in, see App's sizingBalance.
 *
 * Margin sits below, what the position is worth and what it costs to hold are
 * different numbers, and showing only one always turns out to be the wrong one.
 * Free margin is beside it because it is what bounds the next order.
 *
 * Leverage is a tap on the multiplier, which opens its dialog. See Leverage.jsx.
 */
export default function Size({
  instrument, price, balance, leverage, onLeverage, qty, onQty, disabled, tipFor,
  // Called once with the final multiplier when the leverage dialog closes, which
  // is when it is written to the exchange. onLeverage follows every step of the
  // drag; this is the one that saves.
  onLeverageDone,
  // How this market is margined, as the venue reports it, and what pressing it
  // does: opens the picker, which the side panel owns. Empty where the venue has
  // not said, which leaves the control undrawn rather than guessing.
  marginMode = '', onMarginMode,
  // Where this size would be liquidated if it went in now, one figure per side,
  // because nothing is aimed yet: the ticket sizes, the chart picks the side.
  // Zero on a side with no honest estimate, which is drawn as the dash.
  liq = null,
  // Drawn between the margin mode and leverage row and the size: the classic
  // form's price, so the settings that shape an order sit at its top.
  between = null,
  // Drawn under the size line, over the figures: the classic form's TP/SL and
  // its Buy and Sell, so what sends sits right under the size it sends.
  after = null,
}) {
  const step = instrument?.step_size || 0.001
  const qtyDp = instrument?.qty_dp ?? 3
  const priceDp = instrument?.price_dp ?? 2

  // What every figure in this control is denominated in: the venue's own answer
  // off the instrument, with the old assumption as the fallback for the frame
  // before the instrument list lands.
  const quote = instrument?.quote || 'USDC'

  // The field is the quote currency, and the base amount is derived from it.
  //
  // That is the way round people actually size a trade: "put two hundred
  // dollars on this", not "buy 0.00259 BTC". The base figure still matters,
  // it is what the venue is sent, and it has to land on the lot step, so it
  // is shown underneath rather than hidden.
  const { notional, margin, baseQty } = useMemo(() => {
    const n = Number(qty) || 0
    const raw = price > 0 ? n / price : 0
    // Floored to the lot step, because that is what will actually be sent. See
    // features/ticket/lot.js.
    const floored = toLot(raw, step)
    return {
      notional: n,
      margin: leverage > 0 ? n / leverage : n,
      baseQty: floored,
    }
  }, [qty, price, leverage, step])


  const free = balance?.free


  // Everything this balance can put on at this leverage, the venue's cap
  // included: the far end of the size line, its 100% stop, and the Max
  // Position lines. See buyingPowerOf in SizeLine.jsx.
  const buyingPower = buyingPowerOf(free, leverage, instrument)

  // Nothing in the asset this market margins in, and the venue said so.
  //
  // The finite check is the whole condition. A balance nobody has read yet has
  // no available figure at all, and colouring a zero red for a sheet that has
  // not arrived is the same lie as printing the zero in the first place: this
  // has to wait for an answer rather than assume one. See collateralFor.
  const nothingToTradeWith = Number.isFinite(free) && free <= 0

  return (
    <>
      {/* The pair's margin mode and its leverage, side by side at the top of
          the form and with no labels: Isolated and 10x say what they are. The
          two are the same kind of setting, set a market at a time and left
          alone once set, so they wear the same shape and sit together. */}
      <div className="tk-settings">
        {marginMode && (
          <button
            className="lev-x"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-label={`Margin mode, ${marginMode === 'isolated' ? 'Isolated' : 'Cross'}`}
            onClick={onMarginMode}
            {...(tipFor?.('tap to change margin mode') || {})}
          >
            {marginMode === 'isolated' ? 'Isolated' : 'Cross'}
          </button>
        )}

        {/* The multiplier, and the dialog it opens. See Leverage.jsx. */}
        <Leverage
          instrument={instrument}
          balance={balance}
          leverage={leverage}
          onLeverage={onLeverage}
          onLeverageDone={onLeverageDone}
          disabled={disabled}
          tipFor={tipFor}
        />
      </div>

      {between}

      <div className="tk-size">


        <label className="micro">Size</label>
        <AmountField
          boxed
          unit={quote}
          value={qty}
          disabled={disabled}
          onChange={(e) => { onQty(e.target.value.replace(/[^0-9.]/g, '')) }}
          aria-label={`order size in ${quote}`}
          placeholder="0.00"
        />
        {/* What that buys, on the venue's lot step. This is the number actually
            sent, so it is worth seeing before the order goes. */}
        <div className="tk-base dim">
          {baseQty > 0 ? `\u2248 ${fmt(baseQty, qtyDp)} ${instrument?.base || ''}` : ' '}
        </div>

        {/* The line. Size moves inside one range, nothing, up to what the balance
            can carry at the leverage set above it, which is the shape a track is
            for, and the reason leverage comes first: it is what the far end of this
            line is made of. The field above is the same number from the other side:
            type it, or drag to it. The header draws the same line while the
            ticket is hidden, see SizeLine. */}
        <SizeLine
          className="tk-track"
          instrument={instrument}
          balance={balance}
          leverage={leverage}
          qty={qty}
          onQty={onQty}
          disabled={disabled}
        />

        {after}

        <div className="fig-rows">
          {/* What this order would tie up, and what there is to tie up. The first
              is arithmetic on the size above it, notional divided by leverage,
              and the second is the exchange's own figure. */}
          <Row k="Margin" v={notional > 0 ? `${fmt(margin, 2)} ${quote}` : '-'} />
          <Row
            /* "Avbl", Binance's word for it, rather than "free": free margin is
               the venue's term and it reads, to anyone who has not met it, as
               money that costs nothing. What the row answers is how much there
               is left to open with. */
            k="Avbl"
            v={Number.isFinite(free) ? `${fmt(free, 2)} ${quote}` : '-'}
            /* Red on a zero the venue actually reported, with no line of prose
               under it. An account holding none of what this market margins in
               is a fact about one figure, and colouring that figure says it
               where the eye already is. A sentence saying the same thing sat
               under the ticket on every market the account has no balance in,
               which on a terminal listing both contracts for most coins is half
               the markets in the picker.
               Still the dash, never a red zero, while nothing has been read: see
               collateralFor for why those are different claims. */
            bad={nothingToTradeWith || (notional > 0 && exceedsFree(margin, free))}
          />
          {/* The far end of the size line, which the line's stops name only as
              percentages: everything this balance can put on at this leverage,
              the leverage dialog's own Max Position. */}
          <Row k="Max Position" v={buyingPower > 0 ? `${fmt(buyingPower, 2)} ${quote}` : '-'} />
          {/* Estimates, both of them, one under each button. Not coloured: where a position is liquidated is a
              property of the size and leverage chosen, not a fault. Once the
              position exists the venue's own figure is in the positions table. */}
          <Row k="Long Liq Price" v={liq?.long > 0 ? `${fmt(liq.long, priceDp)} ${quote}` : '-'} />
          <Row k="Short Liq Price" v={liq?.short > 0 ? `${fmt(liq.short, priceDp)} ${quote}` : '-'} />
        </div>

        {/* An order under the market's minimum value gets no line here. The
            server refuses it with the minimum named, in the toast, which is where
            the reason for a refused order is read. */}
        {notional > 0 && exceedsFree(margin, free) && (
          <p className="hint tk-warn">
            That needs {fmt(margin, 2)} {quote} of margin and you have {fmt(free, 2)}
          </p>
        )}
      </div>
    </>
  )
}

// `after` is drawn beside the figure and outside its colour: the transfer mark
// on Avbl, which stays its own colour when the figure goes red.
function Row({ k, v, bad, after }) {
  return (
    <div className="fig-row">
      <span className="dim">{k}</span>
      {after ? (
        <span className="fig-with">
          <span className={bad ? 'tk-bad' : ''}>{v}</span>
          {after}
        </span>
      ) : (
        <span className={bad ? 'tk-bad' : ''}>{v}</span>
      )}
    </div>
  )
}

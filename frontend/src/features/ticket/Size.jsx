import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import Dialog from '../../shared/ui/Dialog.jsx'
import StopTrack from '../../shared/ui/StopTrack.jsx'
import { useEscape } from '../../shared/lib/dismiss.js'
import { toLot } from './lot.js'
import { fmt } from '../../shared/lib/format.js'
import { exceedsFree } from '../../shared/lib/money.js'
import AmountField from '../../shared/ui/AmountField.jsx'

// The spacings the stops on the leverage track are cut at.
//
// The track is straight, so a stop sits where its number is: 50x is a third of
// the way along a line that ends at 150. That rules out rungs of 2x, 5x and 10x
// on a market that goes to 150, which all land in the first twenty pixels, so
// the stops are evenly spaced instead, at the smallest of these that leaves no
// more than six gaps: 25 on a 150x market, 5 on a 20x one. The field above the
// track takes any exact number.
const STOP_STEPS = [1, 2, 5, 10, 20, 25, 50]
const MAX_GAPS = 6

// How far apart two stops have to be, as a share of the track, before both get
// a label. About 30px of the 316 the dot travels in a 380px dialog, which is the
// width of "100x" with a little air. It only bites where the ceiling is not a
// multiple of the step and the last stop lands just short of it.
const STOP_GAP = 0.1

// The stops on the size line: shares of what can be put on at the leverage set.
const SIZE_STOPS = [0, 0.25, 0.5, 0.75, 1]

// Where a multiplier sits along the track, 0 to 1.
const levAt = (v, max) => (max > 1 ? (Math.min(Math.max(v, 1), max) - 1) / (max - 1) : 0)

// A rung's ceiling at or above this is no ceiling. A margin table's top rung
// has none, and the server sends that as the largest number a float holds,
// which the dialog printed as a thirty digit limit on Hyperliquid's XRP.
const UNCAPPED = 1e15

// The largest position the exchange allows at a multiplier, in the quote
// currency, or 0 where it has not said or sets no limit. The same reading of
// the ladder as domain.PositionCap on the server: the biggest rung that still
// permits it.
export const positionCap = (tiers, lev) => {
  const most = (tiers || []).reduce(
    (m, t) => (t.max_leverage >= lev && t.max_notional > m ? t.max_notional : m), 0)
  return most >= UNCAPPED ? 0 : most
}

// What 100% leaves for the fill: a taker's fee, and a little for a market
// order or a breakout landing past the price it was sized at. The fee is the
// 0.05% the liquidation estimate assumes; the slip is 0.2%.
const TAKER_FEE = 0.0005
const FILL_SLIP = 0.002

/**
 * The largest notional free margin pays for at a leverage, with the fee on it
 * and room for the fill to land a little worse.
 *
 * Free times leverage, which it was, is a size whose margin is every cent
 * free and whose fee is then paid out of nothing: a breakout on Propr at
 * 100% and 2x, 0.2016 BTC on 4,780 free, was refused at its level with
 * "insufficient balance", four dollars short. A venue judges the order with
 * its fee on, so the far end of the track has to as well.
 */
export const affordableAt = (free, lev) => {
  if (!(free > 0)) return 0
  const l = lev || 1
  return ((free * l) / (1 + l * TAKER_FEE)) * (1 - FILL_SLIP)
}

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
 * Leverage is a tap on the multiplier rather than a track kept on screen. The
 * track it opens is a coarse choice made by feel, with the marks putting 1x and
 * 10x one gesture away, but 7x is a real answer a drag makes annoying, so the
 * multiplier stays typable while the track is open.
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
  // The track is opened by tapping the multiplier, so it is closed by default.
  // `levText` is what the field shows while it is open: the slider writes into it
  // as the dot moves and typing writes into it directly, so the two ways of
  // setting the number are never showing different ones.
  const [levOpen, setLevOpen] = useState(false)
  const [levText, setLevText] = useState(String(leverage))
  // What the multiplier was when the dialog opened, to go back to when it is
  // closed any way but Save.
  const [levFrom, setLevFrom] = useState(leverage)

  const maxLev = instrument?.max_leverage > 0 ? instrument.max_leverage : 25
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

  // Clamped on the way out rather than on every keystroke, because clamping mid
  // typing turns "25" into "2" the moment the 2 lands.
  const commitLev = (raw) => {
    const v = Math.max(1, Math.min(maxLev, Math.round(Number(raw)) || 1))
    onLeverage(v)
    setLevText(String(v))
    return v
  }

  // A typed number past what this market allows. The field keeps it, because
  // clamping mid typing is its own bug, but nothing else takes it: the track
  // stayed where the last good number put it and Enter quietly set the ceiling.
  // 50 typed on a 40x market read as a field stuck on 5. So the number turns
  // red and the ceiling is said under it, while it is still being typed.
  const levOver = Number(levText) > maxLev

  const setLev = (v) => {
    onLeverage(v)
    setLevText(String(v))
  }

  const closeLev = () => {
    const v = commitLev(levText)
    setLevOpen(false)
    onLeverageDone?.(v)
  }

  // Only Save keeps the multiplier. The cross, a click on the backdrop and
  // Escape put back the one the dialog opened on, and nothing is written to
  // the exchange: the track moves the ticket's figures as it goes, so a
  // dismissal that kept them would be a save nobody pressed.
  const dropLev = () => {
    onLeverage(levFrom)
    setLevText(String(levFrom))
    setLevOpen(false)
  }

  // Escape closes it, the way it closes the indicator dialog. The backdrop takes
  // the click that dismisses it, so there is no document-wide pointer listener
  // here fighting the dialog's own controls for the press.
  //
  // Below dropLev rather than above it, which is where the effect this replaces
  // sat: a hook call is evaluated while the component renders, and dropLev is a
  // const declared further down.
  useEscape(dropLev, levOpen)

  // Where the dot sits along the track, 0 to 1, so the part behind it can be
  // filled in. A bare groove gives no sense of where 10x falls between 1 and 125;
  // a filled one says it before the number is read.
  const levT = levAt(Math.min(leverage, maxLev), maxLev)

  // The stops on the track: 1x, every step up to the ceiling, and the ceiling
  // itself, which is always one of them. A step that would sit so near the
  // ceiling that the two labels collide is the one left out.
  const stops = useMemo(() => {
    const step = STOP_STEPS.find((s) => maxLev / s <= MAX_GAPS) ?? Math.ceil(maxLev / MAX_GAPS)
    const out = [1]
    for (let m = step; m < maxLev; m += step) {
      if (m > 1 && 1 - levAt(m, maxLev) >= STOP_GAP) out.push(m)
    }
    if (maxLev > 1) out.push(maxLev)
    return out
  }, [maxLev])

  const free = balance?.free


  // Everything this balance can put on at this leverage: the top of the size
  // track, and the same number its 100% stop lands on. Zero while there is no
  // balance to size against, which is what hides the track, a line whose far
  // end is unknown is a line that cannot be read.
  //
  // Available margin, not equity.
  //
  // Equity is the whole account, and the margin behind an open position is part
  // of it, so with half the account already at work, 50% named a notional that
  // had already been spent and 100% named one the venue would refuse. To put the
  // rest of the account on you had to work out which percentage of the total the
  // remainder happened to be, which is arithmetic the ticket exists to do. Sized
  // against what is actually free, the buttons mean what they say at every point
  // in a session: 100% is the rest of it, whatever is left.
  //
  // It also settles a disagreement the ticket used to have with itself. The
  // Available line below and the warning under it are both measured against
  // free margin, so a 100% that came from equity lit its own warning the moment
  // anything else was open.
  //
  // And never past what the exchange allows at this multiplier. The venue caps
  // the position at each leverage, and a balance that
  // could afford more is still refused above it. So the smaller of the two is
  // the far end of the track, its 100% stop and the Max Position lines, and
  // the exchange's own figure is shown beside it in the dialog.
  const affordable = affordableAt(free, leverage)
  const venueCap = positionCap(instrument?.leverage_tiers, leverage || 1)
  const buyingPower = venueCap > 0 && affordable > venueCap ? venueCap : affordable

  // Whether a percent lands where the size already is, so its stop can say so.
  // Toleranced against the track's own step rather than to the cent: the dot
  // cannot stop on 250.00 when the step is 2.50.
  const pctOn = (p) => buyingPower > 0
    && Math.abs(notional - buyingPower * p) <= Math.max(0.01, buyingPower * 0.001)

  // 25% of what is left to trade with, at the chosen leverage, expressed as the
  // notional it buys.
  //
  // Floored to the cent rather than rounded to it. Rounding goes up half the
  // time, and at 100% up is over: a notional a hundredth above free x leverage
  // posts margin a fraction above what the account has, and the ticket then
  // refuses an order it had just offered. Flooring can only ever leave a cent
  // unspent, which is the harmless direction to be wrong in.
  //
  // Of the far end of the track, so 100% is the Max Position line under it,
  // the venue's cap included, and never a size past it.
  const sizeFor = (pct) => {
    const usd = Math.floor(buyingPower * pct * 100) / 100
    return usd > 0 ? usd.toFixed(2) : ''
  }

  // The share the size was last set to on the line, by a stop or a drag, and
  // the size that set it. While the field still holds that size, the share is
  // what was chosen and the figure follows the balance. Free margin moves with
  // an open position's profit every tick, so a 100% kept as the figure it
  // first named was a size the account could no longer carry a moment later,
  // and the ticket warned "That needs 2,415.10 USDC of margin and you have
  // 2,405.71" about a number it had picked itself. A typed size, or one set
  // anywhere else, is a figure, and stays put.
  const picked = useRef(null)
  const pick = (pct, size) => {
    picked.current = size ? { pct, size } : null
    onQty(size)
  }
  const setPct = (pct) => {
    if (!(buyingPower > 0)) return
    pick(pct, sizeFor(pct))
  }
  // Before paint, so a frame never shows the new Avbl beside the old size,
  // which flashed the warning under the ticket on every tick down.
  useLayoutEffect(() => {
    const p = picked.current
    if (!p) return
    if (qty !== p.size) {
      picked.current = null
      return
    }
    const next = sizeFor(p.pct)
    // Nothing free for the moment leaves the size where it was rather than
    // emptying it: the share comes back with the balance.
    if (!next || next === qty) return
    picked.current = { pct: p.pct, size: next }
    onQty(next)
    // sizeFor is buyingPower read through a closure: the two deps are it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyingPower, qty])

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

        {/* The multiplier, and nothing else, until it is tapped. Leverage gets
            set once and then left alone for the rest of a session, so a track
            parked in the rail takes room from the figures being read
            constantly. */}
        <button
          className="lev-x"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={levOpen}
          aria-label={`Leverage, ${leverage}x`}
          onClick={() => { setLevText(String(leverage)); setLevFrom(leverage); setLevOpen(true) }}
          {...(tipFor?.('tap to set leverage') || {})}
        >
          {leverage}x
        </button>
      </div>

      {between}

      <div className="tk-size">

        {/* In the middle of the window rather than under the button, on the shape
            the indicator dialog already established here. Two reasons it is not a
            popover hanging off the control: the rail is narrow, so a track squeezed
            into its width is a drag with no resolution, 1x to 125x inside a couple
            of hundred pixels, and choosing leverage is a thing you stop to do,
            which is exactly what a scrim says. */}
        {levOpen && (
          <Dialog title="Leverage" label="leverage" onClose={dropLev} align="center" skin="ticket">
            {/* The number itself, at the size of the decision. Typable, because 7x
                is a real answer a drag makes annoying, and it is the same field the
                track writes into as the dot moves. */}
            <div className="lev-big-row">
              <input
                className={`lev-big${levOver ? ' over' : ''}`}
                autoFocus
                inputMode="numeric"
                aria-label="leverage multiplier"
                aria-invalid={levOver || undefined}
                aria-describedby={levOver ? 'lev-over' : undefined}
                value={levText}
                style={{ width: `${Math.max(1, levText.length)}ch` }}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '')
                  setLevText(raw)
                  const v = Number(raw)
                  if (v >= 1 && v <= maxLev) onLeverage(v)
                  // Past the ceiling the track goes to the ceiling, which is
                  // what Enter will set, rather than staying on whatever the
                  // first digit was: 50 passes through 5 on the way.
                  else if (v > maxLev) onLeverage(maxLev)
                }}
                onBlur={() => commitLev(levText)}
                onKeyDown={(e) => { if (e.key === 'Enter') closeLev() }}
              />
              <span className={`lev-suffix${levOver ? ' over' : ''}`}>x</span>
            </div>

            {/* The track, with its stops on the line and their values under them.
                The stops used to be a row of chips below the track, two controls
                for one number a gap apart; on the line, a stop is where the dot
                goes when it is clicked. */}
            <StopTrack
              min={1}
              max={maxLev}
              step={1}
              value={Math.min(leverage, maxLev)}
              t={levT}
              disabled={disabled}
              onChange={setLev}
              label="leverage"
              valueText={`${leverage}x`}
              stops={stops.map((m) => ({
                key: m,
                t: levAt(m, maxLev),
                label: `${m}x`,
                on: leverage === m,
                onPick: () => setLev(m),
              }))}
            >
              {/* Under the track, whose right-hand end is the ceiling it names. */}
              {levOver && (
                <span id="lev-over" className="lev-over" role="status">
                  {`Max leverage on this market is ${maxLev}x`}
                </span>
              )}
            </StopTrack>

            {/* What the multiplier buys, which is the only reason to be in this
                dialog. This said what the multiplier cost instead, the move that
                takes the margin, and what the current size posts against it,
                which was two clauses of arithmetic in a line long enough to need
                two rows of a 380px dialog. The figure a hand on this track is
                reaching for is the ceiling it is raising, and that is one number.

                It is available margin at this multiplier, so it moves as the
                track moves and it is the same ceiling the size buttons fill
                against. Dashes while there is no balance to size from: a maximum
                worked out from a number nobody has read is a guess with a
                decimal point on it. */}
            <div className="lev-notes">
              <p className="dlg-note">
                Max Position {buyingPower > 0 ? `${fmt(buyingPower, 2)} ${quote}` : '-'}
              </p>
              {/* What the exchange allows at this multiplier, whatever the
                  balance. Its own line, because the two limits have different
                  fixes: more balance raises the first, less leverage the
                  second. */}
              {venueCap > 0 && (
                <p className="dlg-note">
                  Max Allowed {fmt(venueCap, 0)} {quote} at {leverage}x
                </p>
              )}
            </div>

            {/* Said plainly, once, where the decision is made rather than in a
                terms page nobody opens with a hand on a track. Both halves of it
                matter and they multiply: leverage sets how far a move has to go
                to take the margin, size sets how much a move is worth, and this
                dialog is where the first one is chosen. */}
            <p className="dlg-warn">
              Selecting more leverage and position size increases your liquidation
              risk. Always manage your trading risk levels.
            </p>

            {/* Cancel and Save, as on every other dialog. Unlike the chart's
                panels a click outside is a Cancel here too: Save writes the
                multiplier to the exchange, see dropLev. */}
            <div className="dlg-actions">
              <button type="button" className="dlg-btn" onClick={dropLev}>Cancel</button>
              <button type="button" className="dlg-btn dlg-primary" onClick={closeLev}>Save</button>
            </div>
          </Dialog>
        )}

        <label className="micro">Size</label>
        <AmountField
          boxed
          unit={quote}
          value={qty}
          disabled={disabled}
          onChange={(e) => { picked.current = null; onQty(e.target.value.replace(/[^0-9.]/g, '')) }}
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
            type it, or drag to it. */}
        {buyingPower > 0 && (
          <StopTrack
            small
            marks={false}
            className="tk-track"
            min={0}
            max={buyingPower}
            /* A thousand stops across the range: fine enough that the dot lands
               where it is put, coarse enough not to fight the cent. */
            step={buyingPower / 1000}
            value={Math.min(notional, buyingPower)}
            t={Math.min(notional, buyingPower) / buyingPower}
            disabled={disabled}
            onChange={(v) => pick(v / buyingPower, v.toFixed(2))}
            label="order size"
            /* A share of what can be put on, at the leverage set above: the
               stops are on the line, the way the leverage dialog puts its
               own, where a row of percent buttons under it used to be. */
            stops={SIZE_STOPS.map((p) => ({
              key: p,
              t: p,
              label: `${p * 100}%`,
              on: pctOn(p),
              onPick: () => setPct(p),
            }))}
          />
        )}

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

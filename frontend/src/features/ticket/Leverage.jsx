import { useMemo, useState } from 'react'
import Dialog from '../../shared/ui/Dialog.jsx'
import StopTrack from '../../shared/ui/StopTrack.jsx'
import { useEscape } from '../../shared/lib/dismiss.js'
import { fmt } from '../../shared/lib/format.js'
import { buyingPowerOf, positionCap } from './SizeLine.jsx'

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

// Where a multiplier sits along the track, 0 to 1.
const levAt = (v, max) => (max > 1 ? (Math.min(Math.max(v, 1), max) - 1) / (max - 1) : 0)

/**
 * The pair's leverage: the multiplier as a button, and the dialog it opens.
 *
 * Leverage is a tap on the multiplier rather than a track kept on screen. The
 * track it opens is a coarse choice made by feel, with the marks putting 1x and
 * 10x one gesture away, but 7x is a real answer a drag makes annoying, so the
 * multiplier stays typable while the track is open.
 *
 * The ticket draws it beside the margin mode, and the header draws it beside
 * the size line while the ticket is hidden, see HeaderSize. One component, so
 * the two save the same way: onLeverage follows every step of the drag, and
 * onLeverageDone is called once with the final multiplier on Save, which is
 * when it is written to the exchange.
 */
export default function Leverage({
  instrument, balance, leverage, onLeverage, onLeverageDone, disabled, tipFor, className = 'lev-x',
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
  const quote = instrument?.quote || 'USDC'

  // What the multiplier buys, for the dialog's notes: everything this balance
  // can put on at it, and what the exchange allows at it. See SizeLine.jsx.
  const buyingPower = buyingPowerOf(balance?.free, leverage, instrument)
  const venueCap = positionCap(instrument?.leverage_tiers, leverage || 1)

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

  return (
    <>
    {/* The multiplier, and nothing else, until it is tapped. Leverage gets
        set once and then left alone for the rest of a session, so a track
        parked in the rail takes room from the figures being read
        constantly. */}
    <button
      className={className}
      disabled={disabled}
      aria-haspopup="dialog"
      aria-expanded={levOpen}
      aria-label={`Leverage, ${leverage}x`}
      onClick={() => { setLevText(String(leverage)); setLevFrom(leverage); setLevOpen(true) }}
      {...(tipFor?.('tap to set leverage') || {})}
    >
      {leverage}x
    </button>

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
    </>
  )
}

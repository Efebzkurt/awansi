import { useState } from 'react'
import { fmt } from '../../../shared/lib/format.js'
import { roiOf } from '../../../shared/lib/money.js'
import { shownSymbol, quoteOf } from '../../../shared/lib/symbol.js'
import { atLiveMark } from '../../ticket/position.js'
import { Icon } from '../../../shared/ui/Icons.jsx'
import { ShareButton } from '../SharePosition.jsx'
import { VenueMark } from './VenueMark.jsx'
import { money, until } from './helpers.js'
import TextField from '../../../shared/ui/TextField.jsx'

/**
 * One open position.
 *
 * Every number here is the venue's own: the mark it is pricing against, the
 * unrealised pnl it computes from that, the margin it has taken and the price
 * at which it takes the position away. None of them is arithmetic done in this
 * tab, funding and fees move the pnl, and a figure derived from entry and
 * mark alone would quietly disagree with the exchange's own app.
 *
 * The one thing done here is carrying the mark and the pnl forward to the
 * venue's newer mark, from the market's own feed when it is on a chart and
 * from the daemon's mark board when it is not, between the account frames that
 * only come when the position changes. See atLiveMark.
 */
export function PositionRow({
  p: held, dp, levels, funding, now, onVenue, onClose, onProtect, onShare, onFocus, focused,
  onMargin, busy, tipFor,
  // How many limit closes are already resting on this market. See
  // limitClosesByMarket.
  limitCloses = 0,
}) {
  const p = atLiveMark(held, funding)
  // How much of this position the two buttons beside it will take off, as the
  // reader typed it.
  //
  // Held as the text and not as a number, because a box that reformats what is
  // in it between keystrokes cannot be typed in: clearing it to type 25 over
  // 100 would put a 0 back the moment it went empty. What is typed is kept, and
  // what it means is worked out at the moment either button is pressed.
  //
  // A hundred to begin with, which is the whole position: that is what these
  // two words have always done, and the share is a thing you change when you
  // want less rather than a thing you set every time you want out. Per row and
  // not per panel, for the same reason two positions are two decisions.
  const [share, setShare] = useState('100')
  // What that text is worth: an integer share of the position, clamped to
  // something the exchange could be asked for. An empty box means the whole
  // position, so a reader who cleared it and pressed market gets what the
  // button has always meant rather than an error.
  const closePct = Math.min(100, Math.max(1, parseInt(share, 10) || 100))
  // "buy", not "long". A position arrives as domain.Position, whose Side is the
  // same two-valued type an order's is, and nothing anywhere sends the word
  // this used to look for, so every position on this tab, long ones included,
  // drew the short tag. chartPosition reads the same field correctly, which is
  // why the line on the chart and the row under it disagreed.
  const long = p.side === 'buy'
  const up = p.upnl > 0
  const down = p.upnl < 0
  const notional = p.qty * (p.mark || p.entry)
  // The return on the margin, as Binance and MEXC print it beside the pnl, and
  // the figure the share card carries; see roiOf.
  const pct = roiOf(p).pct
  const isolated = p.margin_mode === 'isolated'
  // What is behind this position.
  //
  // Two different figures wear the word margin, and which one is honest depends
  // on the mode. In cross it is the initial margin, notional over leverage,
  // because there is nothing else: the position is backed by the account. In
  // isolated the venue keeps a wallet for this market alone, what was posted
  // plus anything added since, and that is the figure its liquidation price is
  // worked from and the one this row's control moves. The initial margin does
  // not move when margin is added, so a row showing it would answer a press
  // with the same number it showed before.
  const margin = isolated && p.iso_wallet > 0 ? p.iso_wallet : p.margin
  return (
    <div
      className={`ord-row pos-row ${long ? 'is-long' : 'is-short'} ${focused ? 'lone' : ''}`}
      /* Pressing the row puts this position on the chart by itself: the market
         it is in, and none of the other orders resting on it. The levels are
         then the only two lines on the chart, which is what makes them
         draggable rather than merely visible.

         Not on the controls inside it. Every one of them is a different act,
         closing, protecting, sharing, changing the share, and a press that
         also rearranged the chart under them would be a second thing nobody
         asked for. */
      onClick={(e) => {
        if (e.target.closest('button, input, a')) return
        onFocus?.(p)
      }}
    >
      {/* Two lines: the pair, and under it where and how it is held, the
          exchange's mark and the margin mode with the leverage. The pair is
          the word the row is found by, so it has its line to itself. */}
      <span className="ord-sym pos-sym">
        {/* B or S on the side's colour, in front of the pair. The phone's card
            leads with it (styles/phone/blotter.css); the desk has its buy and
            sell column and does not draw it. */}
        <b className={`side-tag pos-side-tag ${long ? 'long' : 'short'}`} aria-hidden="true">{long ? 'B' : 'S'}</b>
        <span className="pos-pair">{shownSymbol(p.symbol)}</span>
        <span className="pos-held">
          <VenueMark venue={p.venue} symbol={p.symbol} onPick={onVenue} tipFor={tipFor} />
          {/* How the position is held: the margin mode, and the leverage it was
              opened at. Both belong to the position rather than to any one figure
              in it, which is why they sit against the market's name and not in a
              column, and it is where the venue's own app puts them.

              The leverage is here on the exchange's authority rather than on an
              argument: it says nothing about exposure that the size and the
              notional do not say better, and nothing about risk that the liq
              price and the margin ratio do not say exactly. What it does say is
              what this market is set to, which is what the next order on it
              will be opened at, and that is a fact about the account that is
              legible nowhere else in this terminal. */}
          {(p.margin_mode || p.leverage > 0) && (
            <em className="pos-mode">
              {p.margin_mode === 'isolated' ? 'Iso' : p.margin_mode === 'cross' ? 'Cross' : p.margin_mode}
              {p.margin_mode && p.leverage > 0 ? ' ' : ''}
              {p.leverage > 0 ? `${p.leverage}x` : ''}
            </em>
          )}
        </span>
      </span>
      {/* "buy" and "sell", the same two words the orders tab uses. A position
          is the thing an order became, and calling the same direction by one
          name on one tab and another name on the next makes the reader
          translate between two vocabularies for no gain. */}
      <span className={`ord-side ${long ? 'long' : 'short'}`}>{long ? 'BUY' : 'SELL'}</span>
      {/* Coins, and what they are worth. The leverage tag that used to sit up
          in the market cell said neither: a hundred dollars at 100x and a
          thousand at 10x are the same ten thousand of exposure and the same
          money per tick, so the multiplier distinguished nothing the row cared
          about, and the one question it stood in for, how far away is the
          liquidation, is answered exactly, three cells to the right.

          What was missing is this. A quantity in base units is the size of the
          position in coins and not in money, and "0.1500" is a number you have
          to multiply by the mark beside it before it means anything.

          Inline and dim rather than a column of its own, the way the pnl
          carries its percentage: same fact, second unit. Rounded to three
          figures, because this one is read to know the order of magnitude,
          the exact notional is qty times mark and both are on the row. */}
      <span className="ord-qty">
        {fmt(p.qty, 4)}
        {notional > 0 && <em className="pos-worth">{money(notional, quoteOf(p.symbol))}</em>}
      </span>
      <span className="ord-px">{fmt(p.entry, dp)}</span>
      <span className="ord-px dim">{p.mark > 0 ? fmt(p.mark, dp) : '-'}</span>
      {/* The price at which the venue takes the position away, in its own
          column and the row's own white. It has been the loss red and it has
          been amber, and both said something about it that is not known here:
          red says it happened, amber says it is close. Neither is a fact about
          the level, how close it is is the reader's own arithmetic against
          the mark beside it, and a colour that shouts on every position at
          every distance is not telling them which one to worry about. */}
      <span className="ord-px ord-liq">{p.liq > 0 ? fmt(p.liq, dp) : '-'}</span>
      {/* What holding this costs, and when it is next charged.
          The rate is per interval and signed the way every venue signs it:
          positive means longs pay shorts, so it is a cost to this position when
          its sign matches the side and a payment when it does not. That is what
          the colour says, not up and down, which is what the rest of the row
          means by green and red, but paying and being paid.

          The countdown is the half that changes what somebody does. A rate of
          0.01% is nothing in the abstract and is a decision six minutes before
          it is charged. */}
      <span className="pos-fund">
        {funding ? (
          <>
            {/* White, like every other figure on the row. Red and green here
                meant "you pay" and "you are paid", which is a third thing those
                two colours mean on a panel where they already mean up and down
                and bid and ask, and the rate is a fact about the market
                rather than about this position's luck. Whether it is a cost or
                a payment is the sign against the side, which the row states
                either side of this cell. */}
            <em className="lv-px">
              {funding.rate >= 0 ? '+' : ''}{fmt(funding.rate * 100, 4)}%
              {/* The interval where the venue states one other than the usual
                  eight hours, so an hourly rate is not read as an eighth of
                  what it costs. */}
              {funding.interval_h > 0 && funding.interval_h !== 8 && ` / ${funding.interval_h}h`}
            </em>
            {funding.next_ms > 0 && <em className="pos-fund-in">{until(funding.next_ms, now)}</em>}
          </>
        ) : <em className="pos-bare">-</em>}
      </span>
      {/* The margin, and how much of it is spoken for.
          The ratio is maintenance margin over collateral: the venue's own
          measure of how close this position is to being taken, and the figure
          both of their apps lead with. It earns its place beside the liq price
          rather than instead of it, a liquidation price has to be read
          against the mark to mean anything, and five of them against five
          marks, where 18% and 74% are two numbers a person can rank on sight. */}
      <span className="ord-px dim">
        {isolated ? (
          /* The margin is the thing being changed, so the margin is the thing
             you press. The pencil sits inside the same button rather than
             beside it, one control and not two: on its own the figure read as
             a number like the ones around it, and nothing said it could be
             pressed. The same pencil the target and stop wear.

             Isolated only. A cross position's margin is the account's, there is
             nothing about it to add to, and a control that opened here would be
             offering a transfer the venue refuses. */
          <button
            className="pos-margin-edit"
            disabled={busy}
            onClick={() => onMargin?.(p)}
            aria-label={`Change the margin behind this ${shownSymbol(p.symbol)} position`}
            {...tipFor('Add margin, or take some off')}
          >
            {margin > 0 ? fmt(margin, 2) : '-'}
            <Icon id="edit" size={11} className="pos-margin-icon" />
          </button>
        ) : (margin > 0 ? fmt(margin, 2) : '-')}
        {p.margin_ratio > 0 && <em className="pos-ratio">{fmt(p.margin_ratio * 100, 1)}%</em>}
      </span>
      <span className="pos-pnl-cell">
        <span className={`pos-pnl ${up ? 'up' : ''} ${down ? 'down' : ''}`}>
          {up ? '+' : ''}{fmt(p.upnl, 2)}
          {isFinite(pct) && <em className="pos-pct">{up ? '+' : ''}{fmt(pct, 2)}%</em>}
        </span>
        {/* The card, beside the number it is about. Every exchange has this and
            they all put it here, next to the return, because the return is the
            only thing on the row anybody wants to post. */}
        <ShareButton
          symbol={p.symbol}
          busy={busy}
          tipFor={tipFor}
          onClick={() => onShare(p)}
        />
      </span>
      {/* What is protecting it, from wherever the venue keeps it.
          This is the one thing the orders tab has always shown and the tab with
          the money on it never did, and the reconciliation for it was already
          in this file, written for the rows next door. A position with nothing
          here is one that will be closed by the market or by hand. */}
      <span className="ord-levels pos-levels">
        <span className="pos-lv">
          {levels.tp > 0 && <em className="up">TP <span className="lv-px">{fmt(levels.tp, dp)}</span></em>}
          {levels.sl > 0 && <em className="down">SL <span className="lv-px">{fmt(levels.sl, dp)}</span></em>}
          {levels.tp <= 0 && levels.sl <= 0 && <em className="pos-bare">-</em>}
        </span>
        {/* Changing them from the row.
            The levels on a position could be dragged on the chart and set from
            the ticket, and neither reaches a position in a market this tab is
            not charting, which is most of them, on a panel that lists every
            venue at once. The same pencil the orders tab wears, doing the same
            thing to the thing that actually has money on it. */}
        <button
          className="pos-lv-edit"
          disabled={busy}
          onClick={(e) => onProtect(p, e.currentTarget.getBoundingClientRect())}
          aria-label={levels.tp > 0 || levels.sl > 0
            ? `Change the target and stop on this ${shownSymbol(p.symbol)} position`
            : `Set a target and stop on this ${shownSymbol(p.symbol)} position`}
          {...tipFor(levels.tp > 0 || levels.sl > 0
            ? 'Change the target and stop' : 'Set a target and stop')}
        >
          <Icon id="edit" size={12} />
        </button>
      </span>
      {/* Both ways out, on the row.
          Words rather than a cross: a cross means "cancel this" on the tab
          next door, where the thing being crossed out never traded, and this
          one spends money, it sends an order that takes a live position off.

          Two buttons rather than one that asks how. The question was real and
          the menu answered it, but it stood between the reader and the exit on
          every close, including the ones where the market is running and the
          answer was market before they reached for the mouse. The two answers
          are two words; a row wide enough to name eight figures is wide enough
          to name both.

          Limit first and market second, in the order they cost. Market is the
          one that always works and always pays for it, and it is the only
          control on this row that ends something the moment it is pressed, so
          it is the one that lights in the exit colour under the pointer. */}
      <span className="pos-exit">
        <button
          className="ord-close"
          disabled={busy}
          aria-label={`Close ${closePct}% of this ${shownSymbol(p.symbol)} position with a limit order`
            + (limitCloses > 0 ? `, ${limitCloses} already resting` : '')}
          onClick={() => onClose(p, 'limit', closePct / 100)}
          {...tipFor(limitCloses > 0
            ? `${limitCloses} limit close already resting. This rests another at the live price`
            : 'Rest a limit at the live price. Maker fee, and the market can leave without you')}
        >
          {/* The count of limit closes already out, so a second press is a choice rather than a surprise. */}
          Limit{limitCloses > 0 ? ` (${limitCloses})` : ''}
        </button>
        <button
          className="ord-close"
          disabled={busy}
          aria-label={`Close ${closePct}% of this ${shownSymbol(p.symbol)} position at market`}
          onClick={() => onClose(p, 'market', closePct / 100)}
          {...tipFor('Out now, at whatever the book gives you. Taker fee')}
        >
          Market
        </button>
        {/* How much of it. Beside the two buttons rather than inside them,
            because it is one answer that both of them take: a quarter closed on
            the book and a quarter closed at market are the same decision about
            size and two different decisions about how.

            A box rather than a menu or a row of preset figures. Quarters are
            somebody else's idea of how a position comes off, a third here and
            the rest at the next level is a plan, and no list of four buttons
            has the number in it. It is also the smallest control that can say
            any share, on a row that has no width to spare.

            The share is a share and not a size. What reaches the exchange is
            the venue's own position multiplied on the server and rounded down
            to the lot the market trades in: a quantity computed in a browser is
            a quantity that was true when the tab was opened, and half of a
            stale figure leaves a remainder nobody is watching. */}
        <span className="pos-share">
          <TextField
            className="pos-pct-in"
            type="text"
            inputMode="numeric"
            /* Digits only, and never more than three of them. The clamp to a
               hundred waits until the button is pressed: typing 100 goes
               through 1 and 10, and a box that corrects each of those as it is
               typed is a box that fights the person using it. */
            value={share}
            onChange={(e) => setShare(e.target.value.replace(/\D/g, '').slice(0, 3))}
            /* Leaving it empty means the whole position, so it says so on the
               way out rather than sitting blank and meaning something. */
            onBlur={() => setShare(String(closePct))}
            disabled={busy}
            aria-label={`What share of this ${shownSymbol(p.symbol)} position to close, in percent`}
            {...tipFor('What share of the position to close')}
          />
          <em className="pos-pct-sign">%</em>
        </span>
      </span>
    </div>
  )
}

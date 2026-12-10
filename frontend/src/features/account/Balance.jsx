import { useCallback, useRef, useState } from 'react'
import { fmt } from '../../shared/lib/format.js'
import { useClickOutside, useEscape } from '../../shared/lib/dismiss.js'
import { venueWorth, DOLLAR_ASSETS, dexesApart, dexLabel } from '../../shared/lib/money.js'
import { emblemFor, nameOf } from '../../shared/lib/venues.js'
import { Icon } from '../../shared/ui/Icons.jsx'
import SelectButton from '../../shared/ui/SelectButton.jsx'

/**
 * What you have, in the header, beside the account it belongs to.
 *
 * The exchange the next order spends is the one figure drawn, and the total
 * across every exchange is in its hover. Every other wallet opens in a menu under the header and can be
 * shut again, because most of the time the answer you want is the one account
 * you are trading, and the rest is a number you check rather than watch. It
 * used to unroll inline, which pushed every control to its left sideways the
 * moment it opened.
 *
 * Signed in with nothing connected it reads $0 rather than disappearing. An
 * empty space where money goes is read as a bug; a zero is read as the truth,
 * which it is, there is no exchange here yet.
 *
 * Neither figure takes --up or --down. Those are the candle colours and the
 * user can theme them to white under the mono preset; equity is not a candle
 * and not a side. Money is --bright, and the only colour here is --alarm on a
 * venue that could not be read.
 */
export default function Balance({
  balances, total, venue, streams, stale, connected = 0, tipFor, onRefresh, onSelect,
  // Opens the move between Hyperliquid's Crypto and xyz balances. Given only
  // where they are held apart, and drawn in Hyperliquid's block, under the two
  // figures it moves.
  onMove,
  // Venues whose money is kept out of the total (Propr's is the firm's). While
  // one is selected the header shows its own figure alone.
  apart,
  // What is drawn under a venue's row, in its block, by venue: Propr's
  // challenge picker and rules. Under the row rather than inside it, since
  // the row is a button and the picker is another. This file knows nothing
  // about what it says.
  under = {},
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  useClickOutside(wrap, close, open)
  useEscape(close, open)
  // Whether the icon is turning. Not the same question as whether the
  // exchanges are being asked, and that is the whole of it: the answer can come
  // back inside a frame, and an icon that stops a fifth of the way round is a
  // glitch rather than a thing that finished. So the request decides when the
  // turning may stop and the animation decides when it does, at the top of a
  // turn, where the arrows are back where they started.
  const [spinning, setSpinning] = useState(false)
  // Whether a read is in flight, as the animation's own handler sees it. A ref
  // because that handler fires between renders and needs the answer as it is
  // then, not as it was when the frame it belongs to was drawn.
  const asking = useRef(false)

  const refresh = useCallback(() => {
    if (asking.current) return
    asking.current = true
    setSpinning(true)
    Promise.resolve(onRefresh?.()).catch(() => {}).then(() => {
      asking.current = false
      // Nothing is turning under reduced motion, so there is no end of a turn
      // to wait for: the class comes off here or it never comes off at all.
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        setSpinning(false)
      }
    })
  }, [onRefresh])

  // One whole turn, however short the read was. Every iteration ends with the
  // icon exactly where it started, so this is the only moment stopping is
  // invisible.
  const onTurnEnd = useCallback(() => {
    if (!asking.current) setSpinning(false)
  }, [])

  // Pressing a wallet in the menu points the terminal at its exchange. The
  // menu shuts either way, because the press was the answer to the question
  // the menu was opened for. Nothing is sent for the exchange already chosen.
  const pick = useCallback((v) => {
    setOpen(false)
    if (v && v !== venue) onSelect?.(v)
  }, [venue, onSelect])

  const list = Object.values(balances)
  const selected = venue ? balances[venue] : null
  const stream = venue ? streams[venue] : null

  // One row per exchange, with what it holds in each collateral asset under it.
  //
  // The exchange is said once, with its dollar worth, and the assets it is
  // made of are listed beneath it.
  //
  // A venue that has not answered yet has no lines under it, and holds its
  // dash.
  //
  // A Hyperliquid account that keeps xyz apart (a manual one) is two purses
  // in one currency, and the lines under it are those instead: Crypto and
  // xyz, each with what it holds. USDC once, the sum of the two, said nothing
  // the head did not, and hid that an xyz order can only spend the second.
  const rows = list.map((b) => ({
    venue: b.venue,
    value: venueWorth(b),
    assets: b.error || !b.assets ? []
      : dexesApart(b) ? b.dexes.map((d) => ({ asset: dexLabel(d.dex), total: d.equity, dollars: true }))
      : b.assets,
    bal: b,
  }))

  // Whether the figure on screen is being refreshed.
  //
  // Marked on the total as well as on the split, which is the bug this replaces:
  // the stale flag only ever reached the per-venue figure, and that figure is
  // only drawn when two exchanges are connected. With one, which is almost
  // everybody, a balance from a stream that had dropped an hour ago was drawn
  // exactly like a live one.
  const anyStale = stale
    || !!selected?.stale
    || !!stream?.stale
    || list.some((b) => b.stale)

  const broken = list.filter((b) => b.error)

  // The exchange the switch wears: the one being traded, or the first
  // connected while none is chosen.
  const worn = rows.some((r) => r.venue === venue) ? venue : rows[0]?.venue
  // The menu's order: the one being traded on top, the rest as they came.
  const listed = [...rows.filter((r) => r.venue === worn), ...rows.filter((r) => r.venue !== worn)]

  // The selected account, when the total leaves it out. A total that does not
  // move while you trade would otherwise be the only figure in the header, and
  // the money the next order spends nowhere on screen.
  const own = venue && apart?.has(venue) && selected ? selected : null

  // No balance yet, and the two reasons for that are not the same claim.
  //
  // An account with no exchange connected has a balance of zero and the header
  // says so. An account with a key that has not answered yet has a balance
  // nobody knows, and the header used to say zero about that too, for the
  // second or two before the first frame arrived, and for as long as an
  // exchange took to attach. Somebody watching their own money saw $0 and then
  // saw it become $25, which is the sequence you would see if it had actually
  // been zero a moment ago.
  //
  // So a connected exchange with nothing read yet says nothing: a dash, and a
  // tip that says it is being read. Zero is a figure, and a figure has to be
  // true.
  if (list.length === 0) {
    const reading = connected > 0
    return (
      <div className="bals">
        <div
          className="bal bal-total"
          {...(tipFor?.(reading
            ? 'reading your balance from the exchange'
            : 'no exchange connected yet') || {})}
        >
          <span className="bal-k"><span className="bal-label">Balance</span></span>
          <span className={`bal-v ${reading ? 'bal-wait' : 'bal-zero'}`}>
            {reading ? '-' : '$0'}
          </span>
        </div>
      </div>
    )
  }

  // The total across every exchange, drawn in the balance's own place while it
  // is hovered rather than as a second figure beside it. The strip carries the
  // one number the next order spends, and the rest is a number you check. It
  // carries its own stale and error marks, because the total is the figure an
  // exchange that could not be read makes wrong.
  //
  // With an account the total leaves out selected (Propr), its own figure
  // stands in the total's place instead, alone: the firm's money and yours are
  // two separate accounts, and the one the next order spends is the one shown.
  const whole = own ? {
    label: 'Balance',
    value: own.error ? NaN : venueWorth(own),
    stale: !!own.stale || !!stream?.stale,
    error: own.error ? `${nameOf(venue)} could not be read` : '',
  } : {
    label: 'Balance',
    value: total,
    stale: anyStale,
    error: broken.length
      ? `${broken.map((b) => b.venue).join(', ')} could not be read`
      : '',
  }

  return (
    <div className={`bals ${open ? 'on' : ''}`} ref={wrap}>
      {/* Ask the exchanges again. Before the figures, so the reader meets
          the way to refresh them before the numbers it refreshes.
          The figures keep themselves current, so this is for the minute after
          you have moved money on the exchange's own app and want the header to
          agree without waiting for the next reconcile. */}
      {onRefresh && (
        <button
          className={`bal-refresh${spinning ? ' spinning' : ''}`}
          onClick={refresh}
          onAnimationIteration={onTurnEnd}
          aria-label="Refresh total balance"
          {...(tipFor?.('Refresh total balance') || {})}
        >
          <Icon id="refresh" size={13} />
        </button>
      )}

      {/* The total, under its own name. It used to be the selected exchange's
          figure under the exchange's name, with the total behind a hover; with
          one exchange the two are the same number, and the name told nobody
          anything. Each exchange's own figure is in the menu beside it. */}
      <Figure
        {...whole}
        big
        tipFor={tipFor}
      />

      {/* Every connected wallet, and the switch that shows it. Drawn with one
          exchange too: a switch that only appears once a second key is
          connected is a control nobody learns to find.
          Rows rather than exchanges, because one exchange can hold two
          collateral assets. */}
      {rows.length > 0 && (
        <>
          {/* The switch wears the mark of the exchange being traded, like a
              select showing its value. A bare chevron said there was a list
              and nothing about what was in it. */}
          <SelectButton
            className={`sel-btn bal-more ${open ? 'on' : ''}`}
            open={open}
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="menu"
            aria-label={open ? 'hide connected exchanges' : 'show connected exchanges'}
            {...(tipFor?.(open
              ? 'hide connected exchanges'
              : `Trading on ${nameOf(worn)}. Connected exchanges`) || {})}
          >
            <Mark venue={worn} />
          </SelectButton>

          {/* Below the header rather than inside it, so opening it moves
              nothing that was already on screen. */}
          {open && (
            <div className="bal-menu" role="menu" aria-label="balances">
              <div className="bal-menu-k">Connected exchanges</div>
              {/* One block per exchange: its row, and under it what belongs
                  to that exchange alone, so two accounts never read as one. */}
              {listed.map((r) => (
                <div key={r.venue} className="bal-venue-block">
                  <Row
                    venue={r.venue}
                    value={r.value}
                    assets={r.assets}
                    stale={r.bal.stale || streams?.[r.venue]?.stale}
                    error={r.bal.error}
                    current={r.venue === venue}
                    onPick={onSelect ? () => pick(r.venue) : undefined}
                    tipFor={tipFor}
                  />
                  {under[r.venue]}
                  {r.venue === 'hyperliquid' && onMove && (
                    <button
                      type="button"
                      className="link-btn bal-move"
                      role="menuitem"
                      onClick={() => { setOpen(false); onMove() }}
                    >
                      Move USDC Between Accounts
                    </button>
                  )}
                </div>
              ))}
              {/* The sum of the column, under it. The header carries the same
                  figure, but a column of numbers with no line beneath it leaves
                  the reader to add it up. */}
              <div className="bal-row bal-row-total">
                <span className="bal-row-k">Total</span>
                <span className={`bal-row-v ${anyStale ? 'bal-stale' : ''}`}>
                  {Number.isFinite(total) ? unit(total) : '-'}
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// A figure that is not being refreshed says so on the figure itself.
//
// Not only in the tooltip: a number nobody hovers is a number read as current,
// and this is the one place where "the exchange stopped talking to us" has to
// be visible without being asked for.
// A balance figure with the unit it is actually in.
//
// Two decimals on a dollar, because that is what a cent is. More on anything
// else, because 0.0184 BTC written to two is 0.02 and written to none is
// nothing at all, and the assets that are not dollars are exactly the ones
// whose interesting digits are small. Trailing zeros come off so an round
// figure does not read as a rounded one.
function unit(value, asset) {
  if (!asset || DOLLAR_ASSETS.has(asset)) return `$${fmt(value, 2)}`
  const fixed = value.toFixed(8).replace(/\.?0+$/, '')
  return `${fixed || '0'} ${asset}`
}

// One exchange in the menu: its mark and name on the left, its dollar worth on
// the right, so a column of them reads straight down the numbers. Beneath it,
// one quieter line per collateral asset, in that asset's own unit.
//
// A button where the menu can switch exchange, because the row is where the eye
// already is when it finds the wallet it wants to trade from. The exchange the
// ticket is pointed at is marked, so the menu also answers which of these the
// next order spends. Spans rather than divs inside, which is all a button may
// hold.
function Row({ venue, value, assets = [], stale, error, current, onPick, tipFor }) {
  const label = nameOf(venue)
  const mark = emblemFor(venue)
  const figure = Number.isFinite(value) ? unit(value) : '-'
  const tip = error
    ? error
    : stale
      ? 'not being refreshed right now; this is the last figure the exchange sent'
      : onPick && current
        ? `${label} is the exchange you are trading on`
        : onPick
          ? `Switch to ${label}`
          : `${label} balance`
  const Tag = onPick ? 'button' : 'div'
  const lines = assets.map((a) => `${a.asset} ${unit(a.total, a.dollars ? '' : a.asset)}`)
  const name = [`${label} ${figure}`, ...lines].join(', ')

  return (
    <Tag
      className={`bal-row bal-venue${onPick ? ' bal-row-pick' : ''}`}
      role="menuitem"
      {...(onPick ? {
        type: 'button',
        onClick: onPick,
        'aria-current': current ? 'true' : undefined,
        'aria-label': current ? `${name}, selected` : `${name}, switch to ${label}`,
      } : {})}
      {...(tipFor?.(tip) || {})}
    >
      <span className="bal-venue-head">
        <span className="bal-row-k">
          {mark && <img className="bal-logo" src={mark} alt="" />}
          {label}
          {stale && <span className="bal-demo">Stale</span>}
        </span>
        <span className={`bal-row-v ${error ? 'bal-bad' : ''} ${stale ? 'bal-stale' : ''}`}>
          {figure}
        </span>
      </span>
      {assets.map((a) => (
        <span key={a.asset} className="bal-sub">
          <span className="bal-sub-k">{a.asset}</span>
          <span className={`bal-sub-v ${stale ? 'bal-stale' : ''}`}>
            {Number.isFinite(a.total) ? unit(a.total, a.dollars ? '' : a.asset) : '-'}
          </span>
        </span>
      ))}
    </Tag>
  )
}

// The exchange's mark on the switch: its logo, or its initial where it has
// none.
function Mark({ venue }) {
  const src = emblemFor(venue)
  const cls = 'bal-mark'
  return src
    ? <img className={cls} src={src} alt="" data-venue={venue} />
    : <span className={`${cls} bal-mark-letter`} data-venue={venue} aria-hidden="true">{nameOf(venue).charAt(0)}</span>
}

// The figure in the header. Hovered, it becomes `hover` in the same place:
// the selected exchange's balance turns into the total across all of them,
// label and number both, and turns back when the pointer leaves.
function Figure({ hover, tipFor, ...base }) {
  const [over, setOver] = useState(false)
  const shown = over && hover ? hover : base
  const { stale, error } = shown
  // A tip only for what the figure cannot say itself: that it is wrong, or
  // old. The name of what it is, it says in its own label.
  const tip = error
    ? error
    : stale
      ? 'not being refreshed right now; this is the last figure the exchange sent'
      : ''

  return (
    <div
      className={`bal ${base.big ? 'bal-total' : ''}`}
      onMouseEnter={() => setOver(true)}
      onMouseLeave={() => setOver(false)}
      {...((tip && tipFor?.(tip)) || {})}
    >
      {/* Both labels and both figures are laid in the same cell and only the
          one shown is visible, so the box is as wide as the wider of the two
          and nothing beside it moves when the pointer arrives. */}
      <span className="bal-swap">
        {[base, hover].filter(Boolean).map((f, i) => (
          <span key={i} className={`bal-face${f === shown ? '' : ' bal-hidden'}`} aria-hidden={f !== shown}>
            <FigureFace {...f} />
          </span>
        ))}
      </span>
    </div>
  )
}

function FigureFace({ label, value, asset, stale, error }) {
  return (
    <>
      <span className="bal-k">
        {/* Its own span, so the phone's header can drop the words and keep
            the marks beside them. */}
        <span className="bal-label">{label}</span>
        {/* Which collateral asset this line is, where a venue has more than
            one. Beside the exchange rather than next to the figure, because
            what the row names is a wallet and the number is what is in it. */}
        {asset && <span className="bal-asset dim">{asset}</span>}
        {stale && <span className="bal-demo">Stale</span>}
      </span>
      <span className={`bal-v ${error ? 'bal-bad' : ''} ${stale ? 'bal-stale' : ''}`}>
        {/* A blank where a balance was reads as zero, and zero is a much more
            alarming lie than a dash.

            The unit is not decoration. This header also carries sizes,
            leverage and a symbol, and a bare 25 beside them is a number without
            a unit, it could be contracts. Every figure that is money says so.

            A dollar sign only where the figure is dollars. The venue total and
            the cross-venue total are, being sums of dollar collateral. A row
            for one asset is that asset, and half a bitcoin of collateral
            written "$0.50" would be out by four orders of magnitude. */}
        {Number.isFinite(value) ? unit(value, asset) : '-'}
      </span>
    </>
  )
}

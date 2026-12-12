// Wallets: other traders' Hyperliquid accounts, followed by address.
//
// A list of saved addresses, each with what it is worth, its profit not yet
// taken and its open positions, largest first, read again every ten seconds.
// See wallets.js for the list and useWallets.js for the reading.
//
// A position's market is a button where the desk trades on Hyperliquid:
// pressing it charts that market in the active pane, the way a watchlist row
// does. On another exchange the market may not exist, so it is only a name.

import { useRef, useState } from 'react'
import WidgetFrame from '../../shared/ui/WidgetFrame.jsx'
import TextField from '../../shared/ui/TextField.jsx'
import Button from '../../shared/ui/Button.jsx'
import IconButton from '../../shared/ui/IconButton.jsx'
import EmptyState from '../../shared/ui/EmptyState.jsx'
import { CoinIcon } from '../../shared/ui/CoinIcon.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'
import { baseOf, dexOf } from '../../shared/lib/symbol.js'
import { moveItem, shiftOf, useReorder } from '../../shared/lib/reorder.js'
import { MAX_NAME, addWallet, equityOf, foldWallet, labelOf, price, removeWallet, size, usd } from './wallets.js'
import { useWallets } from './useWallets.js'

const toneOf = (v) => (!Number.isFinite(v) || v === 0 ? '' : v > 0 ? 'up' : 'down')
const pct = (f) => (Number.isFinite(f) ? `${f > 0 ? '+' : ''}${(f * 100).toFixed(1)}%` : '')

/** Where an address is looked at in full, outside the terminal. */
export const explorerOf = (address) => `https://hypurrscan.io/address/${address}`

export default function Wallets({ frame, wallets, setWallets, onChart = null, tipFor }) {
  const [adding, setAdding] = useState(false)
  // The order is the user's, set the way the watchlist's is: the pen puts the
  // list in edit mode, and a wallet is carried to its place there, pressed
  // and moved with a mouse, held and moved with a finger, or Alt and an arrow
  // from the keyboard. See shared/lib/reorder.js.
  const [editing, setEditing] = useState(false)
  const byAddress = useWallets(wallets.map((w) => w.address))
  const listRef = useRef(null)
  const move = (from, to) => {
    if (to < 0 || to >= wallets.length) return
    setWallets((list) => moveItem(list, from, to))
  }
  const { drag, press } = useReorder({ listRef, enabled: editing, onMove: move })

  // Closed from the frame's own cross, which is put away while editing, as
  // the watchlist's is: beside the tick it reads as "discard these changes",
  // and the order is already kept.
  return (
    <WidgetFrame
      {...frame}
      className={`wf-wal${editing ? ' wal-editing reorder-editing' : ''}${drag ? ' reorder-carrying' : ''}`}
      tipFor={tipFor}
      onClose={editing ? null : frame?.onClose}
      actions={(
        <>
          <IconButton
            className="wf-btn"
            on={adding}
            onClick={() => setAdding((a) => !a)}
            label="add a wallet to follow"
            tip="Add a wallet"
            tipFor={tipFor}
            icon={<Icon id="plus" size={14} />}
          />
          {wallets.length > 1 && (
            <IconButton
              className="wf-btn"
              toggle
              on={editing}
              onClick={() => setEditing((e) => !e)}
              label={editing ? 'done editing' : 'edit the order'}
              tip={editing ? 'Done' : 'Edit the order'}
              tipFor={tipFor}
              icon={<Icon id={editing ? 'check' : 'edit'} size={14} />}
            />
          )}
        </>
      )}
    >
      <div className="wf-pane wal-body" ref={listRef}>
        {adding && (
          <AddForm
            onAdd={(address, name) => {
              const got = addWallet(wallets, address, name)
              if (got.list) {
                setWallets(got.list)
                setAdding(false)
              }
              return got.error || ''
            }}
            onCancel={() => setAdding(false)}
          />
        )}
        {wallets.length === 0 && !adding && (
          <div className="wal-empty">
            <EmptyState mark="position">
              Follow a trader by their Hyperliquid address: their positions, entries and profit, read live.
            </EmptyState>
            <Button className="wal-empty-btn" onClick={() => setAdding(true)}>Add a wallet</Button>
          </div>
        )}
        {wallets.map((w, i) => (
          <Wallet
            key={w.address}
            wallet={w}
            read={byAddress[w.address]}
            onChart={onChart}
            onFold={(folded) => setWallets((list) => foldWallet(list, w.address, folded))}
            onRemove={() => setWallets((list) => removeWallet(list, w.address))}
            tipFor={tipFor}
            editing={editing}
            carried={drag?.from === i}
            offset={!drag ? 0 : drag.from === i ? drag.dy : shiftOf(i, drag.from, drag.over, drag.height)}
            onPress={press(i)}
            onStep={(d) => move(i, i + d)}
          />
        ))}
      </div>
    </WidgetFrame>
  )
}

function AddForm({ onAdd, onCancel }) {
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const submit = (e) => {
    e.preventDefault()
    setError(onAdd(address, name))
  }
  return (
    <form className="wal-add" onSubmit={submit}>
      <TextField
        className="wal-field"
        value={address}
        onChange={(e) => { setAddress(e.target.value); setError('') }}
        placeholder="Address, 0x..."
        aria-label="wallet address"
        aria-invalid={error ? 'true' : undefined}
        spellCheck={false}
        autoComplete="off"
        autoFocus
      />
      <TextField
        className="wal-field"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name (optional)"
        aria-label="name for the wallet"
        maxLength={MAX_NAME}
        autoComplete="off"
      />
      {error && <p className="form-error wal-error" role="alert">{error}</p>}
      <div className="wal-add-row">
        <Button type="submit" className="wal-add-btn">Follow</Button>
        <button type="button" className="link-btn wal-cancel" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function Wallet({
  wallet, read, onChart, onFold, onRemove, tipFor,
  editing = false, carried = false, offset = 0, onPress, onStep,
}) {
  const s = read?.summary
  const eq = equityOf(s, read?.spot)
  // Shut while the order is being edited, without touching what is kept: a
  // wallet with twenty positions open is a card taller than the panel, and
  // nobody can carry that past its neighbours.
  const open = !wallet.folded && !editing
  const label = labelOf(wallet)
  // Alt and an arrow carries the focused wallet one place, as on the
  // watchlist. Focus stays on the name, so the key can be pressed again.
  const onKeyDown = (e) => {
    if (!editing || !e.altKey) return
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    onStep?.(e.key === 'ArrowUp' ? -1 : 1)
  }
  return (
    <section
      className={`wal-card${carried ? ' reorder-carried' : ''}`}
      aria-label={label}
      data-reorder-row=""
      onPointerDown={editing ? onPress : undefined}
      style={offset ? { transform: `translateY(${offset}px)` } : undefined}
    >
      {editing && (
        <span className="reorder-grip" aria-hidden="true">
          <Icon id="grip" size={14} />
        </span>
      )}
      <header className="wal-head">
        {/* Inert while editing rather than disabled, as a watchlist row is:
            a disabled button cannot take focus, and the keyboard carries a
            wallet by focusing it. */}
        <button
          type="button"
          className="wal-name"
          onClick={editing ? undefined : () => onFold(open)}
          onKeyDown={onKeyDown}
          aria-expanded={editing ? undefined : open}
          aria-disabled={editing || undefined}
          aria-keyshortcuts={editing ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
          title={wallet.address}
        >
          <Icon id="chevron" size={12} className={`wal-caret${open ? '' : ' shut'}`} />
          <span className="wal-label">{label}</span>
        </button>
        {/* The whole account, as Hyperliquid totals it, named on the card.
            Until the rest of it has been read it is the perps alone, and
            says so: a trader who keeps their profit on spot has a perps
            account a fraction of their size. */}
        <span
          className="wal-equity"
          {...(tipFor ? tipFor(eq
            ? "Hyperliquid's own total for the account: perps, spot, staked HYPE, its other perp exchanges and vaults."
            : 'Perps account value: margin plus unrealised profit. The rest of the account is still being read.') : {})}
        >
          <em className="wal-equity-t">{eq ? 'Equity' : 'Perp equity'}</em>
          {eq ? usd(eq.total) : s ? usd(s.equity) : '-'}
        </span>
        <a
          className="icon-btn wal-btn"
          data-no-carry=""
          href={explorerOf(wallet.address)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`open ${label} on Hypurrscan`}
          {...(tipFor ? tipFor('Open on Hypurrscan') : {})}
        >
          <Icon id="external" size={13} />
        </a>
        <IconButton
          className="wal-btn"
          data-no-carry=""
          onClick={onRemove}
          label={`stop following ${label}`}
          tip="Remove"
          tipFor={tipFor}
          icon={<Icon id="trash" size={13} />}
        />
      </header>
      {/* Where the equity is. A unified account has no perps account of its
          own: its spot is the margin, and the profit open on its positions,
          the line under this one, is already in that spot. */}
      {eq && (
        <div className="wal-sub wal-split">
          {eq.perps != null && <span><span className="dim">Perps</span> {usd(eq.perps)}</span>}
          <span><span className="dim">Spot</span> {usd(eq.spot)}</span>
          {eq.other > 0 && (
            <span {...(tipFor ? tipFor('Staked HYPE, perps on the other perp exchanges, and vaults') : {})}>
              <span className="dim">Other</span> {usd(eq.other)}
            </span>
          )}
          {eq.unified && (
            <span className="dim" {...(tipFor ? tipFor('Unified account: the spot balance is the perps margin, and holds their open profit') : {})}>
              unified
            </span>
          )}
        </div>
      )}
      <div className="wal-sub">
        {!s && !read?.error ? (
          <span className="dim">Reading...</span>
        ) : !s ? (
          <span className="down">Could not be read: {read.error}</span>
        ) : (
          <>
            <span className={toneOf(s.upnl)}>{usd(s.upnl, true)}</span>
            <span className="dim">
              {s.positions.length === 0 ? 'no open positions'
                : `${s.positions.length} ${s.positions.length === 1 ? 'position' : 'positions'}, ${usd(s.exposure)}`}
            </span>
            {read.error && <span className="down" title={read.error}>stale</span>}
          </>
        )}
      </div>
      {open && s?.positions.length > 0 && (
        <ul className="wal-pos-list">
          {s.positions.map((p) => <Position key={p.symbol} p={p} onChart={onChart} />)}
        </ul>
      )}
    </section>
  )
}

function Position({ p, onChart }) {
  const base = baseOf(p.symbol)
  const dex = dexOf(p.symbol)
  const coin = (
    <>
      <CoinIcon base={base} dex={dex} cls="wal-coin" size={16} />
      <span className="wal-coin-name">{p.coin}</span>
    </>
  )
  return (
    <li className="wal-pos">
      <div className="wal-line">
        {onChart ? (
          <button type="button" className="wal-market" onClick={() => onChart(p.symbol)} aria-label={`chart ${p.coin}`}>
            {coin}
          </button>
        ) : (
          <span className="wal-market">{coin}</span>
        )}
        <span className={`ord-side ${p.long ? 'long' : 'short'}`}>
          {p.long ? 'Long' : 'Short'}{p.leverage ? ` ${p.leverage}x` : ''}
        </span>
        <span className={`wal-pnl ${toneOf(p.upnl)}`}>
          {usd(p.upnl, true)}
          {Number.isFinite(p.roe) && <span className="wal-roe"> {pct(p.roe)}</span>}
        </span>
      </div>
      <div className="wal-line wal-facts">
        <span title={`${size(p.qty)} ${p.coin}`}>{usd(p.value)}</span>
        <span><span className="dim">Entry</span> {price(p.entry)}</span>
        <span><span className="dim">Mark</span> {price(p.mark)}</span>
        {/* A cross position the account can carry to zero has none. */}
        {p.liq > 0 && <span><span className="dim">Liq</span> {price(p.liq)}</span>}
      </div>
    </li>
  )
}

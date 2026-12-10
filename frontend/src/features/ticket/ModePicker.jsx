import { useState } from 'react'
import Choices from '../../shared/ui/Choices.jsx'
import Dialog from '../../shared/ui/Dialog.jsx'
import { useEscape } from '../../shared/lib/dismiss.js'
import { shownSymbol } from '../../shared/lib/symbol.js'

/**
 * The margin mode of one market: what it is set to, and the picker it opens.
 *
 * Set a market at a time, so it sits in the ticket beside the leverage, where
 * it changes with the pair on screen rather than waiting a menu deeper for
 * somebody to go and look.
 */

// The two margin modes, in the words the API reports, described by what a
// position's margin is shared with and how much a liquidation can take.
const MARGIN_MODES = [
  {
    value: 'cross',
    label: 'Cross',
    description: [
      'Every cross position shares one balance.',
      'A position running a loss can draw on the margin behind the others.',
      'A liquidation can take that whole balance, along with the positions still open in it.',
    ],
  },
  {
    value: 'isolated',
    label: 'Isolated',
    description: [
      'Each position has its own margin, set aside for it alone.',
      'A liquidation takes only that margin and stops at that position.',
      'Margin can be added to or removed from the position.',
    ],
  },
]

/**
 * The Margin Mode picker, for one market. On a market the venue trades on
 * isolated margin alone, as most of xyz's are, Cross is not offered: every
 * press of it would be refused.
 */
export function MarginModeDialog({ account, venue, symbol, onlyIsolated = false, onClose }) {
  const name = shownSymbol(symbol)
  return (
    <ModeDialog
      title="Margin Mode"
      scope={name}
      options={onlyIsolated ? MARGIN_MODES.filter((m) => m.value === 'isolated') : MARGIN_MODES}
      current={account.marginTypes?.[symbol] || null}
      note={onlyIsolated
        ? `Hyperliquid trades ${name} on isolated margin only.`
        : `Applies to ${name} only. Hyperliquid refuses the change while this market has a position open.`}
      onSend={(mode) => account.setMarginType(venue, symbol, mode)}
      onClose={onClose}
    />
  )
}

/**
 * A picker for a mode: the modes on cards with what each does written inside,
 * a note under them, and a Confirm that sends the change.
 *
 * In the leverage dialog's shape, flat panel, hairline, micro title and flat
 * buttons, because both open over the instrument.
 *
 * Picking a card only selects it. The change is a signed request to the venue,
 * so it goes when Confirm is pressed and not when a card is, which also means a
 * card can be clicked just to read it. Confirm stays off while the selection is
 * the mode already set: there is nothing to send.
 *
 * `current` is null until the venue has said, and then nothing is lit and
 * nothing can be picked. `scope` names what the setting applies to, where that
 * is narrower than the account.
 *
 * Closes on success, because the row it was opened from now shows the new mode.
 * A refusal stays in here, where the question was asked: the venue's sentence
 * is worth reading next to the cards that explain it.
 */
function ModeDialog({ title, scope, options, current, note, onSend, onClose }) {
  // Null until somebody picks, rather than a copy of the current mode taken on
  // open, so an answer that lands after this opened still lights the right card.
  const [picked, setPicked] = useState(null)
  const [error, setError] = useState('')
  // The request and whatever read follows it, a second or two on a good
  // connection, with the button saying so rather than sitting there untouched.
  const [sending, setSending] = useState(false)
  const selected = picked ?? current
  const nothingToSend = current === null || selected === current

  useEscape(onClose)

  const confirm = async () => {
    setError('')
    setSending(true)
    try {
      await onSend(selected)
      onClose()
    } catch (e) {
      setError(String(e?.message || e))
      setSending(false)
    }
  }

  return (
    <Dialog
      title={title}
      scope={scope}
      onClose={onClose}
      align="center"
      skin="ticket"
      className="dlg-confirm"
    >
      <Choices
        label={title}
        options={options}
        value={selected}
        disabled={current === null || sending}
        onChange={(v) => { setPicked(v); setError('') }}
      />

      {/* Under the cards rather than over them: it qualifies the choice, and
          the cards are what somebody came here to read. */}
      <p className="hint dim">{note}</p>

      {error && <p className="form-error">{error}</p>}

      <div className="dlg-actions">
        <button className="dlg-btn" onClick={onClose}>Cancel</button>
        <button
          className="dlg-btn dlg-primary"
          disabled={sending || nothingToSend}
          aria-busy={sending || undefined}
          onClick={confirm}
        >
          {sending ? <><span className="spin" />Switching</> : 'Confirm'}
        </button>
      </div>
    </Dialog>
  )
}

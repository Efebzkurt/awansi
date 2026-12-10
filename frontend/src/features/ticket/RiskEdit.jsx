const NAMES = { order: 'Order', stop: 'Stop', target: 'Target' }

/**
 * The box that stands in for a level's caption while its worth is retyped.
 *
 * Sized and placed on the caption itself, so the figure being changed does not
 * move while it is being changed. Enter commits, Escape and a press that lands
 * anywhere else put it away.
 *
 * Enter is stopped here rather than left to the browser, and that is the whole
 * reason this is a component and not four lines of JSX. Committing opens the
 * question about resizing the order, and that dialog's action button takes
 * focus as it mounts, which happens while this very keydown is still being
 * handled. The browser then sends the rest of that press, its keypress, to
 * whatever has focus by the time it gets there: the button. So the order was
 * resized the instant the figure was typed, with the question flashing past
 * unanswered. The press belongs to this box, so this box spends it.
 */
export default function RiskEdit({ what, value, quoteAsset, x, y, onCommit, onClose }) {
  return (
    <div className="risk-edit" style={{ left: x, top: y - 2 }}>
      <span className="risk-what">{NAMES[what]}</span>
      <input
        className="risk-in"
        autoFocus
        defaultValue={value}
        inputMode="decimal"
        onMouseDown={(e) => e.stopPropagation()}
        onBlur={onClose}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { onClose(); return }
          if (e.key !== 'Enter') return
          e.preventDefault()
          // A stop reads "-20.00", so a stop being retyped is often typed back
          // with its minus. The sign is which level this is; what is being set
          // is how much it is worth.
          const want = Math.abs(Number(e.currentTarget.value))
          onClose()
          if (!isFinite(want) || want <= 0) return
          onCommit(want)
        }}
      />
      <span className="risk-unit">{quoteAsset}</span>
    </div>
  )
}

import { levelOffers } from '../../ticket/levels.js'

// What can be added to the line, or sent from it. One list, opened from the
// gear and offered in the right-click menu, so the two ways in cannot drift.
// One level follows the cursor until a click decides it; both at once are
// proposed where a plan's would be, to be dragged and then sent.
export default function LevelItems({ position, onAddLevels, onSendLevels, onSendLevelAt, setAiming, done }) {
  if (!position || position.staged) return null
  const { adds, sends } = levelOffers(position)
  return (
    <>
      {adds.map(([w, label]) => (
        <button
          key={`add-${w}`}
          className="ctx-item"
          onMouseDown={() => {
            if (w === 'both' || !onSendLevelAt) onAddLevels?.(w)
            else setAiming({ which: w })
            done()
          }}
        >
          {label}
        </button>
      ))}
      {sends.map(([w, label]) => (
        <button
          key={`send-${w}`}
          className="ctx-item"
          onMouseDown={() => { onSendLevels?.(w); done() }}
        >
          {label}
        </button>
      ))}
    </>
  )
}

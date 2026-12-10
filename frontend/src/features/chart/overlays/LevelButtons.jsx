import { Icon } from '../../../shared/ui/Icons.jsx'

// The crosses and the gear inside the boxes that name the levels, and the list
// the gear opens. Placed where the paint measured a slot for each, see
// `levelCrossAt` in Chart.jsx.
export default function LevelButtons({
  levelCrosses, levelCrossAt, gearZones, gearMenu, setGearMenu, plot, tipFor, levelItems,
}) {
  return (
    <>
      {/* The way off a level, inside the box that names it.

          One button doing the work of four. What it means is `cross` above; all
          that is left here is putting it where the box measured a slot for it,
          and taking the ink the box says shows on its own colour. Square to the
          slot and transparent, so it reads as the right-hand end of the block
          rather than as a control parked on top of one. */}
      {levelCrosses.map((c) => {
        const at = levelCrossAt[c.zone]
        if (!at) return null
        return (
          <button
            key={c.zone}
            className="drop-level"
            aria-label={c.label}
            {...tipFor(c.tip, 'Delete')}
            style={{
              left: at.x,
              top: at.y,
              width: at.w,
              height: at.h,
              color: at.ink,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={c.run}
          >
            {'\u2715'}
          </button>
        )
      })}
      {/* The gear beside the entry's cross: a target, a stop, or both, added to
          the chart without sending, and sent from here once they are where
          they should be. The same square the cross sits in, one along. */}
      {gearZones.map((z) => {
        const at = levelCrossAt[`${z}-gear`]
        if (!at) return null
        return (
          <button
            key={`${z}-gear`}
            className="drop-level"
            aria-label="Add a target or a stop"
            aria-haspopup="menu"
            aria-expanded={gearMenu}
            {...tipFor('Add a target or a stop')}
            style={{ left: at.x, top: at.y, width: at.w, height: at.h, color: at.ink }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setGearMenu((v) => !v)}
          >
            <Icon id="gear" size={11} stroke={2.5} />
          </button>
        )
      })}
      {gearMenu && levelCrossAt['entry-gear'] && gearZones.length > 0 && (
        <div
          className="ctx"
          role="menu"
          style={{
            left: Math.min(levelCrossAt['entry-gear'].x, plot.x + plot.w - 150),
            top: levelCrossAt['entry-gear'].y + levelCrossAt['entry-gear'].h + 4,
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {levelItems(() => setGearMenu(false))}
        </div>
      )}
    </>
  )
}

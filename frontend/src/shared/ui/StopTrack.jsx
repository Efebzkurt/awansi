/**
 * A slider with stops on it: the line, the dot, a mark on the line at each
 * stop, and the stop's value written under it. A press on the mark or on its
 * value puts the dot there.
 *
 * The leverage dialog's track (1x, 5x, 10x up to the market's ceiling) and the
 * ticket's size line (0% to 100% of what can be put on) are both this. The
 * size line had a row of percent buttons under a bare line instead, which was
 * two controls for one number.
 *
 * `t` is where the dot is along the line, 0 to 1, which fills the line behind
 * it. Each stop is `{ key, t, label, on, onPick }`: where it sits, what is
 * written under it, whether the value is the one the dot is on (lit), and
 * what a press on it does. `small` is the ticket's size, a thinner line and a
 * smaller dot, with the end values held inside the line's width rather than
 * centred on the end stops, where they would run past the edge of a narrow
 * column. `marks={false}` leaves the marks off the line and keeps the
 * values under it: the size line, where the marks were clutter on a line that
 * thin. `children` go under the values: the leverage ceiling's note.
 */

// A stop nearer the dot than this share of the line is under it, half the dot:
// hidden rather than drawn through the dot, and out of the way of the press
// that picks the dot up.
const UNDER_THUMB = 0.035

// A share of the line as a CSS length. The dot stops half its width short of
// each end, so its centre travels that far in from either side, and a stop
// placed at a plain percentage would drift off the dot toward the ends.
const onTrack = (t) => `calc(var(--stop-half) + (100% - 2 * var(--stop-half)) * ${t})`

export default function StopTrack({
  min, max, step, value, t, onChange, disabled = false, label, valueText,
  stops = [], small = false, marks = true, className = '', children,
}) {
  const fill = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0))
  return (
    <div className={['stop-track', small ? 'stop-track-small' : '', className].filter(Boolean).join(' ')}>
      <div className="stop-rail">
        <input
          className="stop-range"
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          style={{ '--stop-fill': onTrack(fill) }}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={label}
          aria-valuetext={valueText}
        />
        {marks && stops.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`stop-dot${s.t <= fill + 1e-9 ? ' past' : ''}${Math.abs(s.t - fill) < UNDER_THUMB ? ' under' : ''}`}
            style={{ left: onTrack(s.t) }}
            disabled={disabled}
            tabIndex={-1}
            aria-hidden="true"
            onClick={s.onPick}
          />
        ))}
      </div>
      <div className="stop-scale">
        {stops.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`stop-tick${s.on ? ' on' : ''}`}
            style={{ left: onTrack(s.t) }}
            disabled={disabled}
            onClick={s.onPick}
          >
            {s.label}
          </button>
        ))}
      </div>
      {children}
    </div>
  )
}

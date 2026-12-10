import { Icon } from './Icons.jsx'

/**
 * A period's name between a step back and a step on, on a row of its own
 * under a card's heading: the calendar's month, week or year, and the
 * recap's month.
 *
 * `onStep` is called with -1 or 1. `canNext` is false where there is nothing
 * further on to show, the recap's month running now. `children` go at the
 * row's right end: the calendar's total, the recap's reading spinner.
 */
export default function PeriodNav({
  title,
  onStep,
  canNext = true,
  prevLabel = 'Previous',
  nextLabel = 'Next',
  children,
}) {
  return (
    <div className="period-nav">
      <button type="button" className="period-step prev" aria-label={prevLabel} onClick={() => onStep(-1)}>
        <Icon id="chevron" size={14} />
      </button>
      <span className="period-title">{title}</span>
      <button type="button" className="period-step next" aria-label={nextLabel} disabled={!canNext} onClick={() => onStep(1)}>
        <Icon id="chevron" size={14} />
      </button>
      {children}
    </div>
  )
}

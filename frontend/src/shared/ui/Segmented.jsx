/**
 * A row of words where one is chosen: 1D 1W 1M 3M, Daily Weekly Monthly.
 *
 * Four copies of this were written out, the history's range, the profile's
 * period, the balance chart's window and the calendar's view, each a map over
 * its options to the same button with the same pressed state, under a class
 * named after the history tab the first one was in.
 *
 * The options are `{ id, label }`. `label` on the component is the group's name
 * for a screen reader. An option's label may be a picture rather than a word,
 * and then its `name` is what a screen reader calls it.
 */
export default function Segmented({ options, value, onChange, label, className = '' }) {
  return (
    <div className={['seg-group', className].filter(Boolean).join(' ')} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`seg-btn ${value === o.id ? 'on' : ''}`}
          aria-pressed={value === o.id}
          aria-label={o.name}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

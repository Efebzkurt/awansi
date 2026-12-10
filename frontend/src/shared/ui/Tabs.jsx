/**
 * A row of tabs on a rule: the word being read is bright with a line under it,
 * sitting on the rule the row draws along its foot.
 *
 * The blotter's heading, Positions, Open Orders and the histories, and the
 * ticket's Limit and Market. The blotter's was the first, written out as one
 * button per tab under a class named after the orders panel; the ticket's
 * order type wanted the same look, so it is one widget now.
 *
 * Options are `{ id, label }`, as Segmented takes them. A label may carry more
 * than a word (the blotter puts a count beside it). `label` on the component
 * names the row for a screen reader. The row's padding is the caller's,
 * through `className`.
 */
export default function Tabs({ options, value, onChange, label, className = '' }) {
  return (
    <div className={['tabs', className].filter(Boolean).join(' ')} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`tab${value === o.id ? ' on' : ''}`}
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

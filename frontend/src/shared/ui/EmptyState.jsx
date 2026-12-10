/**
 * What a list says when it has nothing in it: a small mark of the thing that
 * is missing, and a sentence under it, centred in the space the list would
 * fill.
 *
 * A picture of the thing that is missing rather than a warning triangle:
 * nothing is wrong here, and an alarm glyph over "you have no open orders"
 * would say there is. `mark` picks it: 'order' is a level with something
 * waiting on it, which also stands for a trade; 'position' is a candle with a
 * side; 'list' is rows of markets; 'rate' is a percentage. The blotter's tabs,
 * the trades, the watchlist and the funding widget wear this.
 */
export default function EmptyState({ mark = 'order', className = '', children }) {
  return (
    <div className={`empty-state${className ? ` ${className}` : ''}`}>
      <svg
        className="empty-mark"
        width="26"
        height="26"
        viewBox="0 0 26 26"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        aria-hidden="true"
      >
        {mark === 'position' ? (
          <>
            <path d="M8 6.5v13M18 6.5v13" />
            <rect x="4.5" y="10" width="7" height="7" rx="1" />
            <rect x="14.5" y="8" width="7" height="7" rx="1" />
          </>
        ) : mark === 'list' ? (
          <>
            <circle cx="6" cy="8" r="1.2" />
            <circle cx="6" cy="13" r="1.2" />
            <circle cx="6" cy="18" r="1.2" />
            <path d="M10 8h11M10 13h11M10 18h7" strokeDasharray="3 3" />
          </>
        ) : mark === 'rate' ? (
          <>
            <path d="M19.5 6.5l-13 13" />
            <circle cx="8" cy="8" r="2.4" />
            <circle cx="18" cy="18" r="2.4" />
          </>
        ) : (
          <>
            <path d="M3.5 13h6M16.5 13h6" strokeDasharray="3 3" />
            <circle cx="13" cy="13" r="3.2" />
          </>
        )}
      </svg>
      <p className="hint dim">{children}</p>
    </div>
  )
}

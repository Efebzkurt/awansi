/**
 * The avatar, drawn rather than fetched.
 *
 * Nobody wants their Google photograph next to their positions, and a service
 * that keeps one has kept a face it has no use for. So an account's mark is
 * generated from its id: the same id always draws the same figure, two ids
 * essentially never draw the same one, and none of it leaves the browser.
 *
 * What makes a generated mark look designed rather than random is holding most
 * of it still. The ground is always a gradient between two hues a fixed
 * distance apart, the figure is always one large form off-centre with one small
 * one against it, and only the hue, the forms and their placement vary. Letting
 * every property loose, which is what the first version of this did, gives
 * you noise in a rounded square.
 */

/** A stable 32-bit hash of a string. FNV-1a: short, no dependency, good spread. */
function hash(seed) {
  let h = 0x811c9dc5
  const s = String(seed || '')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * The forms. Each draws inside a 100-box and is placed by the caller.
 *
 * Big, simple and closed, a disc, an arc, a leaf, a chevron. Small shapes
 * scattered around a square read as debris; one large form reads as a mark.
 */
const FORMS = [
  (fill, o) => <circle cx="50" cy="50" r="34" fill={fill} opacity={o} />,
  (fill, o) => <path d="M16 84 A68 68 0 0 1 84 16 L84 84 Z" fill={fill} opacity={o} />,
  (fill, o) => <path d="M50 12 A38 38 0 0 1 88 50 A38 38 0 0 1 50 88 A38 38 0 0 1 50 12 Z" fill={fill} opacity={o} />,
  (fill, o) => <path d="M20 78 L50 22 L80 78 Z" fill={fill} opacity={o} />,
  (fill, o) => <rect x="18" y="18" width="64" height="64" rx="18" fill={fill} opacity={o} />,
  (fill, o) => <path d="M14 50 A36 36 0 0 1 86 50 L14 50 Z" fill={fill} opacity={o} />,
]

export default function Identicon({ seed, size = 22, className = '' }) {
  const h = hash(seed)

  // One hue decides the whole card; the second is a fixed step around the wheel
  // so the two always agree. Saturation and lightness are constant, which is
  // most of why a set of these looks like a set.
  const hue = h % 360
  const alt = (hue + 38) % 360
  const id = `ic${h.toString(36)}`

  const form = FORMS[h % FORMS.length]
  const mark = FORMS[(h >>> 9) % FORMS.length]

  // The large form sits off-centre and turned; the small one is pinned to a
  // corner, which keeps the composition from being a target every time.
  const spin = ((h >>> 5) % 8) * 45
  const corner = (h >>> 13) % 4
  const dx = corner % 2 ? 26 : -26
  const dy = corner > 1 ? 26 : -26

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`hsl(${hue} 68% 52%)`} />
          <stop offset="100%" stopColor={`hsl(${alt} 72% 38%)`} />
        </linearGradient>
      </defs>

      <rect width="100" height="100" rx="24" fill={`url(#${id})`} />

      {/* White at low opacity rather than a third hue: it tints towards whatever
          is under it, so the figure belongs to the ground it sits on. */}
      <g transform={`rotate(${spin} 50 50)`}>
        {form('#fff', 0.22)}
        <g transform={`translate(${dx} ${dy}) scale(0.42)`}>
          <g transform="translate(69 69)">{mark('#fff', 0.5)}</g>
        </g>
      </g>
    </svg>
  )
}

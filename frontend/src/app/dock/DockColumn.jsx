import { useRef } from 'react'

// The shortest a widget in a column is dragged to: its tab and a few rows.
const MIN_H = 120

/**
 * A column of the row holding more than one widget, one under another, each
 * with its share of the height (see dock.js). Between each two is a strip
 * that is dragged to share the height differently.
 *
 * The column is what the row lays out and what is resized sideways, by the
 * grip on its edge facing the chart, like a widget on its own. `lead` is the
 * widget the row knows the column by, the top one.
 *
 * A drag between two widgets sets their heights on the page as it goes and
 * says the new shares once, when it is let go: the shares are the desk's, saved
 * with it, and a save on every step of the pointer would be sixty saves for
 * one decision.
 */
export default function DockColumn({ lead, width, minWidth, grip, sizes, onSizes, children }) {
  const cells = useRef([])
  const items = Array.isArray(children) ? children : [children]

  const onSplit = (i) => (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    const els = cells.current.slice(0, items.length)
    const hs = els.map((el) => el.getBoundingClientRect().height)
    // Each cell's grow in pixels for the length of the drag, so the two being
    // shared can be set directly and the rest stay as they are.
    els.forEach((el, j) => { el.style.flexGrow = String(hs[j]) })
    const pair = hs[i] + hs[i + 1]
    const y0 = e.clientY
    const onMove = (m) => {
      const top = Math.max(MIN_H, Math.min(pair - MIN_H, hs[i] + m.clientY - y0))
      els[i].style.flexGrow = String(top)
      els[i + 1].style.flexGrow = String(pair - top)
    }
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      const grows = els.map((el) => Number(el.style.flexGrow) || 0)
      els.forEach((el) => { el.style.flexGrow = '' })
      const sum = grows.reduce((a, b) => a + b, 0)
      if (sum > 0) onSizes(grows.map((g) => g / sum))
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  return (
    <div
      className="dock-col"
      data-widget={lead}
      style={{ width: width ? `${width}px` : undefined, minWidth: `${minWidth}px` }}
    >
      {grip && (
        <div
          className={`col-grip at-${grip.edge}`}
          // From the width drawn, see useColumnWidth.
          onMouseDown={(e) => grip.onGrip(e, e.currentTarget.parentElement?.getBoundingClientRect().width)}
          role="separator"
          aria-orientation="vertical"
        />
      )}
      {items.map((node, i) => [
        i > 0 && (
          <div
            key={`split-${i}`}
            className="row-grip"
            onMouseDown={onSplit(i - 1)}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Share the height"
          />
        ),
        <div
          key={node?.key ?? i}
          className="dock-cell"
          ref={(el) => { cells.current[i] = el }}
          style={{ flexGrow: sizes?.[i] ?? 1 }}
        >
          {node}
        </div>,
      ])}
    </div>
  )
}

// Where a panel fixed to the window goes, beside or under the thing that
// opened it, so that it stays on screen.
//
// Every popover here is fixed and placed by measurement, because the places
// they open from scroll or clip: the drawing rail, a widget's tab, an
// indicator row, a colour row, the blotter's date range. They all ask the same
// two questions, and these are the one answer to each. Pure, so the arithmetic
// is testable without a layout engine.

/** A start along one axis that keeps `size` inside `limit`, `edge` from either end. */
export function fit(want, size, limit, edge = 8) {
  return Math.max(edge, Math.min(want, limit - size - edge))
}

/**
 * Beside a box: on the preferred side when the panel fits there, on the other
 * when it fits there instead, and pinned inside the window when it fits on
 * neither. Returns the panel's left. The colour grid and its picker open
 * with it: when the right was their only answer, a narrow window put the picker
 * past the edge of the screen and the plus that opens it looked dead.
 */
export function besideBox(left, right, width, winW, gap = 8, edge = 8, prefer = 'right') {
  const onRight = right + gap
  const onLeft = left - gap - width
  const rightFits = onRight + width <= winW - edge
  const leftFits = onLeft >= edge
  if (prefer === 'left') {
    if (leftFits) return onLeft
    if (rightFits) return onRight
  } else {
    if (rightFits) return onRight
    if (leftFits) return onLeft
  }
  return Math.max(edge, winW - width - edge)
}

/**
 * Under a box when the panel fits there, over it when it fits there instead,
 * and pinned inside the window when it fits neither, where the stylesheet's
 * max-height takes over. Returns the panel's top.
 */
export function belowOrAbove(top, bottom, height, winH, gap = 6, edge = 8) {
  const below = bottom + gap
  if (below + height <= winH - edge) return below
  const above = top - gap - height
  if (above >= edge) return above
  return fit(below, height, winH, edge)
}

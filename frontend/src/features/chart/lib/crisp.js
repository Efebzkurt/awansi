// Where a line goes, and how wide it is, so that both its edges fall on whole
// device pixels.
//
// The canvas is scaled by devicePixelRatio, so a CSS pixel is 1.25 device
// pixels at 125%. A 1.5px line there is 1.875 device pixels, and drawn where
// its price fell it covered two rows at one price and three faint ones at the
// next: lines of one colour and one width read as different weights, and as
// the chart is dragged the same line went faint and heavy and faint again.
// `Math.round(y) + 0.5` is the answer only at 100%. Snapped here, a width is
// the same whole number of device pixels wherever the line is, and never less
// than one.
//
// Every line on the chart goes through this: the levels, the drawing tools,
// and each point of the VWAP, its bands and the overlays, whose flat runs are
// where the difference shows.
//
// A line set thinner than one device pixel, the VWAP's bands at 0.6, is
// drawn one pixel wide at that fraction of its ink: `ink` is what to multiply
// the alpha by. A hairline stays a hairline rather than turning into a full
// pixel of colour, and stays crisp.
//
// `at` and the width come back in CSS pixels, the units the context draws in.
export function crisp(g, at, width) {
  const k = g.getTransform?.()?.a || 1
  const w = Math.max(1, Math.round(width * k))
  const start = Math.round(at * k - w / 2)
  return { at: (start + w / 2) / k, width: w / k, ink: Math.min(1, Math.max(0, width * k)) }
}

/**
 * The chart canvas's size: its backing store in device pixels, and the CSS
 * size that shows that store at exactly one canvas pixel per screen pixel.
 *
 * The store is a whole number of device pixels, the box it sits in rarely is:
 * a chart 527px wide at 125% is 658.75 device pixels. The CSS size used to
 * be the box's, 527px, so the browser stretched 658 pixels over 658.75 to
 * fill it. Barely a stretch, and it ruins exactly what the candle painter
 * works to keep crisp: a one pixel candle sat on a pixel at the left edge and
 * drifted off it going right, smeared over two half bright pixels two thirds
 * of the way across, so the middle of the chart looked darker than its left
 * and some candles looked closer together than others. Sized to the store
 * instead, the canvas is up to a device pixel narrower than its box, a strip
 * of the ground nobody can see, and nothing is resampled.
 */
export function backingSize(w, h, dpr = 1) {
  const pw = Math.floor(w * dpr)
  const ph = Math.floor(h * dpr)
  return { pw, ph, cssW: pw / dpr, cssH: ph / dpr }
}

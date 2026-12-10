/**
 * The colours this terminal offers, and the only ones it offers.
 *
 * The operating system's colour dialog was what the theme panel used before,
 * and it is the wrong instrument for this job twice over. It hands you sixteen
 * million colours to decorate a chart that reads in about a dozen, so the
 * quickest way to a chart you cannot read is the control we were giving people,
 * and it is a different dialog on every machine, which makes "pick the green
 * from the other one" a different gesture depending on what you are sitting at.
 *
 * So: a fixed grid. Every colour here is legible on the dark ground the chart
 * draws on, and the neutral row carries the greys and near-blacks that a
 * background wants and nothing else does.
 *
 * Rows are hues and columns run light to dark, which is the arrangement people
 * already expect from a swatch grid: find the colour down, find the weight
 * along. The rows go round the wheel, red to purple, with the two muted
 * families last.
 *
 * Every coloured row is built, not collected. It used to be a mix of Material
 * shades and colours borrowed from elsewhere, and a swatch picked from a
 * different family stood out of its row even where its lightness was right: a
 * tan in the browns, a lavender in the purples, a hot blue in the blues. So
 * each row is now one hue in OKLCH, the space where equal numbers look equal,
 * with its lightness in even steps of 0.08 and its chroma easing off toward
 * the light end and held toward the dark, clipped to what a screen can show.
 * Each row is laid through one colour that has to stay pickable, the candle
 * green and red, the accent gold, and that colour sits on a step exactly.
 * test/palette-order.test.js holds the hue and the lightness rules.
 *
 * The neutral row is one longer than the rest, because it is the only row a
 * background is ever chosen from and backgrounds need the range: a hue has no
 * ninth step worth offering, and black is not a shade of anything. It is not
 * evenly stepped either, on purpose: the grounds are all near the dark end.
 */
export const SWATCHES = [
  // Neutrals: text-white through to the ground itself, ending at black.
  //
  // Pure black last. It is where an OLED panel draws no light at all, and the
  // mono preset has always used it, so until it was here, the one background
  // this terminal ships was the one background the grid could not offer, and
  // picking mono left the swatch beside "background" matching nothing.
  ['#ffffff', '#d1d4dc', '#9598a1', '#787b86', '#4f5966', '#2a2e39', '#161a21', '#0e1117',
    '#000000'],
  // Red, through the falling candle.
  ['#ffd0cf', '#ffaead', '#ff8285', '#f7525f', '#d63b4b', '#b62337', '#970124', '#6d0017'],
  // Orange.
  ['#ffdec0', '#ffbf83', '#ff9800', '#dc8301', '#bb6e02', '#9a5a02', '#7b4700', '#5a3200'],
  // Gold, through the accent.
  ['#fff2d5', '#ffd778', '#f0b90b', '#d2a100', '#b38903', '#967200', '#7a5c02', '#5c4500'],
  // Green, through the rising candle.
  ['#c9ffc9', '#abeaac', '#89d28b', '#66bb6a', '#51a155', '#3c8741', '#276e2d', '#0d5317'],
  // Teal.
  ['#d2fff8', '#abece3', '#85d4ca', '#5cbdb2', '#26a69a', '#038c81', '#027269', '#01564f'],
  // Cyan.
  ['#9bf1ff', '#68deef', '#26c6da', '#04abbd', '#0490a0', '#047683', '#005d68', '#01434a'],
  // Blue.
  ['#edf6ff', '#c4e1ff', '#93c9ff', '#5bb0ff', '#2196f3', '#007dd2', '#0065ac', '#014c83'],
  // Violet, the blue side of purple.
  ['#ede7ff', '#d9cbff', '#c1adf3', '#aa90e3', '#9474d2', '#7e57c2', '#6741a4', '#4d2884'],
  // Purple, the red side.
  ['#fcefff', '#f8cbff', '#e7a9f1', '#d389e0', '#bf69ce', '#ab47bc', '#8f319f', '#711580'],
  // The muted end, for lines that are context rather than the thing being
  // watched: brown, then blue-grey.
  ['#fbede8', '#e6d5cf', '#d0bab3', '#b9a097', '#a3877d', '#8d6e63', '#74584e', '#594037'],
  ['#e3f0f7', '#cadae2', '#aec1ca', '#93a8b3', '#78909c', '#627883', '#4c616b', '#354851'],
]

/** Every swatch, flat. */
export const ALL_SWATCHES = SWATCHES.flat()

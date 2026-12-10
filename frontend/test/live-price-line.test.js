import { describe, expect, it } from 'vitest'
import { paintLivePrice } from '../src/features/chart/engine/paint/livePrice.js'
import { T } from '../src/features/chart/lib/theme'

// A canvas that remembers the lines it was asked to stroke, with the style and
// the dash each one was stroked in.
function canvas() {
  const lines = []
  let path = []
  let dash = []
  let stroke = null
  const g = {
    save() {}, restore() {}, clip() {}, rect() {},
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    stroke() { lines.push({ path, dash, colour: stroke }) },
    setLineDash(d) { dash = d },
    set strokeStyle(v) { stroke = v },
    set fillStyle(_) {}, set textAlign(_) {}, set lineWidth(_) {},
    fillRect() {}, fillText() {},
  }
  return { g, lines }
}

const plot = { x: 0, y: 0, w: 700, h: 400 }
const scene = (close, livePinned) => ({
  bars: { n: 2, open: [100, 100], close, formingIndex: 1 },
  plot,
  toY: (p) => 400 - p,
  priceW: 60,
  dp: 2,
  live: { status: 'live', snap: { price: close[1] } },
  livePinned,
})

describe('the live price line', () => {
  it('is not drawn until the tag is clicked', () => {
    const { g, lines } = canvas()
    paintLivePrice(g, scene([100, 110], false))
    expect(lines).toEqual([])
  })

  it('runs dotted across the plot at the live price once it is', () => {
    const { g, lines } = canvas()
    paintLivePrice(g, scene([100, 110], true))
    expect(lines).toHaveLength(1)
    const [line] = lines
    expect(line.dash.length).toBeGreaterThan(0)
    expect(line.path).toEqual([[plot.x, 290.5], [plot.x + plot.w, 290.5]])
  })

  it('takes the colour of the tag, green on an up bar and red on a down one', () => {
    const up = canvas()
    paintLivePrice(up.g, scene([100, 110], true))
    expect(up.lines[0].colour).toBe(T.up)

    const down = canvas()
    paintLivePrice(down.g, scene([100, 90], true))
    expect(down.lines[0].colour).toBe(T.down)
  })
})

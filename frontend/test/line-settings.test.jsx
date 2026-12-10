import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import LineSettings from '../src/features/chart/LineSettings.jsx'
import { paint } from '../src/features/chart/lib/drawings.js'
import { paintIndicatorOverlays, paintVwap } from '../src/features/chart/engine/paint/overlays.js'
import { DEFAULT_INDICATORS } from '../src/features/chart/lib/catalogue.js'
import { T } from '../src/features/chart/lib/theme.js'
import { weights } from '../src/features/chart/Thickness.jsx'

/**
 * How a line on the chart looks, set by double clicking it.
 *
 * An indicator gets the panel its gear opens, now with a thickness; a drawing
 * gets its own colour and thickness. Nothing here changes what a line is
 * computed from.
 */

afterEach(cleanup)

// The weights opened out, from the row that stands for the weight in use.
const open = () => {
  const shut = document.querySelector('.lw-row .cp-line[aria-expanded="false"]')
  if (shut) fireEvent.click(shut)
}
// One of the three weights, pressed.
const pick = (name) => {
  open()
  fireEvent.click(document.querySelector(`.lw-chip[aria-label="${name}"]`))
}
// The weight that is ringed as in use, once they are opened out.
const ringed = () => {
  open()
  return document.querySelector('.lw-chip.on')?.getAttribute('aria-label') ?? null
}

describe('the settings a double click opens', () => {
  it('sets an indicator\'s thickness from three weights, its own default the thinnest', () => {
    const patch = vi.fn()
    render(
      <LineSettings
        target={{ kind: 'ind', key: 'ma2' }}
        indicators={DEFAULT_INDICATORS}
        onIndicatorPatch={patch}
        drawings={[]}
      />,
    )
    expect(ringed()).toBe('Thin')
    pick('Thick')
    expect(patch).toHaveBeenCalledWith('ma2', { width: 3.5 })
  })

  it('shows the weight in use as a row like a colour\'s until it is pressed, then all three, and folds back on a pick', () => {
    render(<LineSettings target={{ kind: 'ind', key: 'ma2' }} indicators={DEFAULT_INDICATORS} drawings={[]} />)
    expect(document.querySelectorAll('.lw-chip')).toHaveLength(0)
    expect(document.querySelector('.lw-row .cp-line').getAttribute('aria-label')).toBe('Thickness: Thin')
    open()
    expect([...document.querySelectorAll('.lw-chip')].map((c) => c.getAttribute('aria-label')))
      .toEqual(['Thin', 'Medium', 'Bold', 'Thick'])
    fireEvent.click(document.querySelector('.lw-chip[aria-label="Medium"]'))
    expect(document.querySelectorAll('.lw-chip')).toHaveLength(0)
  })

  it('opens in the middle of a dimmed window', () => {
    render(<LineSettings target={{ kind: 'ind', key: 'ma2' }} indicators={DEFAULT_INDICATORS} drawings={[]} />)
    const panel = document.querySelector('.ind-set-menu')
    expect(panel.classList.contains('ind-set-centred')).toBe(true)
    expect(panel.parentElement.classList.contains('scrim-center')).toBe(true)
  })

  it('opens nothing for an indicator that is bars rather than a line', () => {
    render(
      <LineSettings
        target={{ kind: 'ind', key: 'vol' }}
        indicators={DEFAULT_INDICATORS}
        drawings={[]}
      />,
    )
    expect(document.querySelector('.lw-chip')).toBe(null)
  })

  it('sets a drawing\'s thickness and colour, on that drawing', () => {
    const update = vi.fn()
    const line = { id: 't', tool: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }
    render(
      <LineSettings
        target={{ kind: 'draw', id: 't' }}
        drawings={[line]}
        onUpdateDrawing={update}
      />,
    )
    pick('Bold')
    expect(update).toHaveBeenLastCalledWith({ ...line, width: 2.83 })
    expect(document.querySelector('.cp-row:not(.lw-row)')).not.toBe(null)
    // Called a colour, so it reads as something to pick, and above the
    // thickness.
    const colour = document.querySelector('.cp-row:not(.lw-row)')
    expect(colour.textContent).toContain('Colour')
    expect(colour.compareDocumentPosition(document.querySelector('.lw-row')) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy()
  })

  it('offers a fib its thickness and not a colour, which its levels already carry', () => {
    const update = vi.fn()
    const fib = { id: 'f', tool: 'fib', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }
    render(<LineSettings target={{ kind: 'draw', id: 'f' }} drawings={[fib]} onUpdateDrawing={update} />)
    expect(ringed()).toBe('Thin')
    pick('Thick')
    expect(update).toHaveBeenLastCalledWith({ ...fib, width: 3 })
    expect(document.querySelector('.cp-row:not(.lw-row)')).toBe(null)
  })
})

// The way the chart theme works: the line shows each change while the panel
// is open, Save or any way out keeps it, and Cancel alone puts it back.
describe('saving the settings a double click opens', () => {
  const line = { id: 't', tool: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }

  // Held by the test the way the chart holds it, so a change shows in the panel.
  function drawing(props = {}) {
    const update = vi.fn()
    const onClose = vi.fn()
    const ui = (d) => (
      <LineSettings target={TARGET} drawings={[d]} onUpdateDrawing={update} onClose={onClose} {...props} />
    )
    const view = render(ui(line))
    pick('Bold')
    view.rerender(ui(update.mock.lastCall[0]))
    return { update, onClose }
  }
  const TARGET = { kind: 'draw', id: 't' }

  it('keeps the change on Save', () => {
    const { update, onClose } = drawing()
    const save = document.querySelector('.dlg-primary')
    expect(save.textContent).toBe('Save')
    expect(save.disabled).toBe(false)
    update.mockClear()
    fireEvent.click(save)
    expect(update).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps the change on a click outside the panel', () => {
    const { update, onClose } = drawing()
    update.mockClear()
    fireEvent.mouseDown(document.querySelector('.scrim-center'))
    expect(update).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps the change on Escape', () => {
    const { update, onClose } = drawing()
    update.mockClear()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(update).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('puts the drawing back on Cancel', () => {
    const { update, onClose } = drawing()
    fireEvent.click([...document.querySelectorAll('.dlg-btn')].find((b) => b.textContent === 'Cancel'))
    expect(update).toHaveBeenLastCalledWith(line)
    expect(onClose).toHaveBeenCalled()
  })

  it('offers Cancel, then Save on its right', () => {
    render(<LineSettings target={TARGET} drawings={[line]} onUpdateDrawing={vi.fn()} />)
    expect([...document.querySelectorAll('.dlg-btn')].map((b) => b.textContent)).toEqual(['Cancel', 'Save'])
  })

  it('resets from an icon in its head, and no button at its foot', () => {
    const update = vi.fn()
    render(<LineSettings target={TARGET} drawings={[{ ...line, colour: '#ff0000', width: 3 }]} onUpdateDrawing={update} />)
    const reset = document.querySelector('[aria-label="Reset to defaults"]')
    expect(reset.closest('.ind-set-title')).not.toBe(null)
    expect(document.querySelector('.ind-set-reset')).toBe(null)
    fireEvent.click(reset)
    expect(update).toHaveBeenLastCalledWith({ ...line, colour: undefined, width: undefined, priceTag: undefined })
  })

  it('has nothing to save until something changes', () => {
    render(<LineSettings target={TARGET} drawings={[line]} onUpdateDrawing={vi.fn()} />)
    expect(document.querySelector('.dlg-primary').disabled).toBe(true)
  })

  it('clears a field set since opening when an indicator is put back', () => {
    const patch = vi.fn()
    const ui = (ind) => (
      <LineSettings target={{ kind: 'ind', key: 'ma2' }} indicators={ind} onIndicatorPatch={patch} drawings={[]} />
    )
    const view = render(ui(DEFAULT_INDICATORS))
    expect('dash' in DEFAULT_INDICATORS.ma2).toBe(false)
    view.rerender(ui({ ...DEFAULT_INDICATORS, ma2: { ...DEFAULT_INDICATORS.ma2, colour: '#ff0000', dash: true } }))
    fireEvent.click([...document.querySelectorAll('.dlg-btn')].find((b) => b.textContent === 'Cancel'))
    expect(patch).toHaveBeenLastCalledWith('ma2', { ...DEFAULT_INDICATORS.ma2, dash: undefined })
  })
})

// A canvas that remembers the style each stroke was made in.
//
// Lines on the chart are drawn whole device pixels wide (see lib/crisp.js),
// so a thickness is checked on a canvas at 2x, where 1.5 and 0.6 and 2.6 are
// 3, 1.2 and 5.2 device pixels: 3, 1 and 5. `ink` is the alpha a line under
// one device pixel is drawn at, so a hairline keeps its weight.
function canvas() {
  const strokes = []
  const g = new Proxy({ strokeStyle: '', lineWidth: 1, globalAlpha: 1 }, {
    get: (t, k) => {
      if (k === 'getTransform') return () => ({ a: 2, d: 2 })
      if (k === 'stroke') return () => strokes.push({ colour: t.strokeStyle, width: t.lineWidth, ink: t.globalAlpha })
      if (k in t) return t[k]
      if (k === 'measureText') return (s) => ({ width: String(s).length * 6 })
      return () => {}
    },
    set: (t, k, v) => { t[k] = v; return true },
  })
  return { g, strokes }
}

const map = { x: (t) => t, y: (p) => 200 - p, plot: { x: 0, y: 0, w: 400, h: 200 } }

describe('an indicator with a thickness of its own', () => {
  const S = (indicators, pickedInd = null) => ({
    bars: { n: 3 }, plot: map.plot, bw: 4, firstVisible: 0, lastVisible: 2,
    toX: (i) => i * 10, toY: (v) => v,
    ind: { mas: [{ key: 'ma1', values: [1, 2, 3], colour: '#f0b90b' }] },
    indicators, pickedInd,
  })

  it('is drawn at it, and two heavier while selected', () => {
    const a = canvas()
    paintIndicatorOverlays(a.g, S({ ma1: { width: 3 } }))
    expect(a.strokes[0].width).toBe(3)
    const b = canvas()
    paintIndicatorOverlays(b.g, S({ ma1: { width: 3 } }, 'ma1'))
    expect(b.strokes[0].width).toBe(5)
  })

  it('is drawn as it always was when saved before it could be set', () => {
    const { g, strokes } = canvas()
    paintIndicatorOverlays(g, S({ ma1: {} }))
    expect(strokes[0].width).toBe(1.5)
    expect(strokes[0].ink).toBe(1)
  })
})

describe('a drawing with a style of its own', () => {
  const line = { id: 't', tool: 'trend', a: { t: 10, p: 10 }, b: { t: 300, p: 150 } }

  it('is drawn in its colour and thickness', () => {
    const { g, strokes } = canvas()
    paint(g, { ...line, colour: '#ff9800', width: 3 }, map)
    expect(strokes[0]).toEqual({ colour: '#ff9800', width: 3, ink: 1 })
  })

  it('keeps its colour while selected, and says so by thickness', () => {
    const { g, strokes } = canvas()
    paint(g, { ...line, colour: '#ff9800', width: 3 }, map, { selected: true })
    expect(strokes[0]).toEqual({ colour: '#ff9800', width: 3.5, ink: 1 })
  })

  it('is drawn as it always was without one', () => {
    const { g, strokes } = canvas()
    paint(g, line, map)
    expect(strokes[0]).toEqual({ colour: T.draw, width: 1.5, ink: 1 })
  })
})

// A session VWAP, the line and three bands either side, on three bars.
describe('a VWAP\'s bands', () => {
  const series = (k) => [100 + k, 100 + k, 100 + k]
  const vwap = {
    from: 0, mults: [1, 2, 3], vwap: series(0),
    upper: [series(1), series(2), series(3)], lower: [series(-1), series(-2), series(-3)],
  }
  const S = (style, pickedInd = null) => ({
    bars: { n: 3, t: [0, 60_000, 120_000] }, bw: 4, firstVisible: 0, lastVisible: 2,
    toX: (i) => i * 10, toY: (v) => v, vwap, vwapBands: true,
    indicators: { vwap: style }, pickedInd,
  })
  // The six band strokes come first, the line last, on top of them.
  const bands = (strokes) => strokes.slice(0, -1).map((s) => s.width)

  it('get heavier with the line while the VWAP is selected, not only the line', () => {
    const a = canvas()
    paintVwap(a.g, S(DEFAULT_INDICATORS.vwap))
    const b = canvas()
    paintVwap(b.g, S(DEFAULT_INDICATORS.vwap, 'vwap'))
    // 0.6 is 1.2 device pixels, drawn as one; 1.6 is 3.2, drawn as three.
    expect(bands(a.strokes)).toEqual(Array(6).fill(0.5))
    expect(bands(b.strokes)).toEqual(Array(6).fill(1.5))
    expect(b.strokes.at(-1).width).toBe(3.5)
  })

  it('are drawn at a thickness of their own, and at the old weight when saved before one', () => {
    const a = canvas()
    paintVwap(a.g, S({ ...DEFAULT_INDICATORS.vwap, bandWidth: 2.6 }))
    expect(bands(a.strokes)).toEqual(Array(6).fill(2.5))
    const b = canvas()
    const { bandWidth: _bandWidth, ...saved } = DEFAULT_INDICATORS.vwap
    paintVwap(b.g, S(saved))
    expect(bands(b.strokes)).toEqual(Array(6).fill(0.5))
  })

  it('take their thickness from a weight in the VWAP\'s gear, and the reset puts it back', () => {
    const patch = vi.fn()
    render(
      <LineSettings
        target={{ kind: 'ind', key: 'vwap' }}
        indicators={{ ...DEFAULT_INDICATORS, vwap: { ...DEFAULT_INDICATORS.vwap, bandWidth: 1.93 } }}
        onIndicatorPatch={patch}
        drawings={[]}
      />,
    )
    const row = document.querySelector('.cp-line[aria-label^="Band thickness"]')
    expect(row.getAttribute('aria-label')).toBe('Band thickness: Bold')
    fireEvent.click(row)
    fireEvent.click(document.querySelector('.lw-chips[aria-label="Band thickness"] .lw-chip[aria-label="Thick"]'))
    expect(patch).toHaveBeenLastCalledWith('vwap', { bandWidth: 2.6 })
    fireEvent.click(document.querySelector('[aria-label="Reset to defaults"]'))
    expect(patch.mock.lastCall[1].bandWidth).toBe(0.6)
  })

  it('on an anchored VWAP, get heavier with its line while it is selected', () => {
    const P = (x) => ({ x, y: 100, bands: [1, 2, 3].map((k) => ({ up: 100 - k, lo: 100 + k })) })
    const m = { ...map, avwap: () => [P(10), P(20), P(30)], avwapStyle: DEFAULT_INDICATORS.avwap }
    const d = { id: 'a', tool: 'avwap', a: { t: 10, p: 100 } }
    const a = canvas()
    paint(a.g, d, m)
    const b = canvas()
    paint(b.g, d, m, { selected: true })
    expect(a.strokes.slice(0, 6).map((s) => s.width)).toEqual(Array(6).fill(0.6))
    expect(b.strokes.slice(0, 6).map((s) => s.width)).toEqual(Array(6).fill(1.1))
  })
})

// A level's price on the scale, switched from its own settings.
describe('a horizontal\'s price on the scale', () => {
  const ray = { id: 'r', tool: 'hray', a: { t: 10, p: 120 }, b: { t: 10, p: 120 } }
  const tags = (d, style) => {
    const shown = []
    paint(canvas().g, d, { ...map, dp: 2, avwapStyle: style, tag: (_g, _y, text) => shown.push(text) })
    return shown
  }

  it('is drawn unless switched off, and a drawing saved before the switch keeps it', () => {
    expect(tags(ray)).toEqual(['120.00'])
    expect(tags({ ...ray, tool: 'hline' })).toEqual(['120.00'])
    expect(tags({ ...ray, priceTag: false })).toEqual([])
  })

  it('is switched in the settings a double click opens, and the reset puts it back', () => {
    const update = vi.fn()
    const { rerender } = render(
      <LineSettings target={{ kind: 'drawing', id: 'r' }} drawings={[ray]} onUpdateDrawing={update} />,
    )
    const box = () => document.querySelector('.ind-set-check')
    expect(box().textContent).toBe('Price on scale')
    expect(box().getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(box())
    expect(update).toHaveBeenLastCalledWith({ ...ray, priceTag: false })

    rerender(
      <LineSettings
        target={{ kind: 'drawing', id: 'r' }} drawings={[{ ...ray, priceTag: false }]} onUpdateDrawing={update}
      />,
    )
    expect(box().getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(document.querySelector('[aria-label="Reset to defaults"]'))
    expect(update.mock.lastCall[0].priceTag).toBeUndefined()
  })

  it('is read and retyped in a box in the settings, on both anchors', () => {
    const update = vi.fn()
    render(
      <LineSettings target={{ kind: 'drawing', id: 'r' }} drawings={[ray]} onUpdateDrawing={update} dp={2} />,
    )
    const box = screen.getByRole('textbox', { name: 'Price' })
    expect(box.value).toBe('120.00')
    // Not per keystroke: a line that jumped to 6 on the way to 64 leaves the chart.
    fireEvent.change(box, { target: { value: '1,234.5' } })
    expect(update).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.blur(box)
    expect(update).toHaveBeenLastCalledWith({ ...ray, a: { t: 10, p: 1234.5 }, b: { t: 10, p: 1234.5 } })
  })

  it('puts the figure back for something that is not a price', () => {
    const update = vi.fn()
    render(
      <LineSettings target={{ kind: 'drawing', id: 'r' }} drawings={[ray]} onUpdateDrawing={update} dp={2} />,
    )
    const box = screen.getByRole('textbox', { name: 'Price' })
    for (const bad of ['abc', '-5', '0', '']) {
      fireEvent.change(box, { target: { value: bad } })
      fireEvent.blur(box)
      expect(box.value).toBe('120.00')
    }
    // Nor is a figure that reads the same at the pair's precision a change.
    fireEvent.change(box, { target: { value: '120.001' } })
    fireEvent.blur(box)
    expect(update).not.toHaveBeenCalled()
  })

  it('has no price box on a drawing that is not a horizontal', () => {
    render(
      <LineSettings target={{ kind: 'drawing', id: 't' }} drawings={[{ ...ray, id: 't', tool: 'trend' }]} />,
    )
    expect(screen.queryByRole('textbox', { name: 'Price' })).toBe(null)
  })

  it('is not offered on a drawing that has no price on the scale', () => {
    render(
      <LineSettings target={{ kind: 'drawing', id: 't' }} drawings={[{ ...ray, id: 't', tool: 'trend' }]} />,
    )
    expect(document.querySelector('.ind-set-check')).toBe(null)
  })

  it('on an anchored VWAP, is one switch in its gear for all of them', () => {
    const P = (x, live) => ({ x, y: 100, v: 99.5, live, bands: [] })
    const d = { id: 'a', tool: 'avwap', a: { t: 10, p: 100 } }
    const m = { ...map, dp: 2, avwap: () => [P(10), P(20, true)] }
    const shown = (style) => {
      const out = []
      paint(canvas().g, d, { ...m, avwapStyle: style, tag: (_g, _y, text) => out.push(text) })
      return out
    }
    expect(shown(DEFAULT_INDICATORS.avwap)).toEqual(['99.50'])
    expect(shown({ ...DEFAULT_INDICATORS.avwap, priceTag: false })).toEqual([])

    const patch = vi.fn()
    render(
      <LineSettings
        target={{ kind: 'ind', key: 'avwap' }} indicators={DEFAULT_INDICATORS} onIndicatorPatch={patch} drawings={[]}
      />,
    )
    fireEvent.click(document.querySelector('.ind-set-check'))
    expect(patch).toHaveBeenLastCalledWith('avwap', { priceTag: false })
  })
})

// A drawing's thinnest weight was its default 1.5 pixels, which on a busy
// chart is a line you look at. It now has a hairline under that.
describe('a hairline for drawings', () => {
  it('offers a drawing half its default under the four weights', () => {
    const update = vi.fn()
    const line = { id: 't', tool: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }
    render(<LineSettings target={{ kind: 'draw', id: 't' }} drawings={[line]} onUpdateDrawing={update} />)
    open()
    expect([...document.querySelectorAll('.lw-chip')].map((b) => b.getAttribute('aria-label')))
      .toEqual(['Hairline', 'Thin', 'Medium', 'Bold', 'Thick'])
    pick('Hairline')
    expect(update).toHaveBeenLastCalledWith({ ...line, width: 0.75 })
  })

  it('leaves an indicator its four weights', () => {
    expect(weights(1.5).map((w) => w.name)).toEqual(['Thin', 'Medium', 'Bold', 'Thick'])
    expect(weights(1, true).map((w) => w.width)).toEqual([0.5, 1, 1.67, 2.33, 3])
  })
})

// On a full screen chart the browser draws that element alone, so a panel put
// on the body was there and could not be seen until full screen was left.
describe('the settings on a full screen chart', () => {
  it('opens inside the full screen element', () => {
    const stage = document.createElement('div')
    document.body.appendChild(stage)
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => stage })
    try {
      const line = { id: 't', tool: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }
      render(<LineSettings target={{ kind: 'draw', id: 't' }} drawings={[line]} onUpdateDrawing={vi.fn()} />)
      expect(stage.querySelector('.lw-row')).not.toBe(null)
    } finally {
      delete document.fullscreenElement
      stage.remove()
    }
  })
})

describe('the four weights', () => {
  it('keep the thinnest and the thickest, with two even steps between', () => {
    expect(weights(1.5).map((w) => [w.name, w.width])).toEqual([
      ['Thin', 1.5], ['Medium', 2.17], ['Bold', 2.83], ['Thick', 3.5],
    ])
    expect(weights(0.6).map((w) => w.width)).toEqual([0.6, 1.27, 1.93, 2.6])
  })

  it('call a width saved at the old middle weight Custom until one is picked', () => {
    render(
      <LineSettings
        target={{ kind: 'ind', key: 'ma2' }}
        indicators={{ ...DEFAULT_INDICATORS, ma2: { ...DEFAULT_INDICATORS.ma2, width: 2.5 } }}
        drawings={[]}
      />,
    )
    expect(document.querySelector('.lw-row .cp-line').getAttribute('aria-label')).toBe('Thickness: Custom')
  })
})

// The reset in the head of the double click's panel is an icon, so it says
// what it does on hover, the way the theme panel's icons do.
describe('the reset icon on the settings a double click opens', () => {
  it('names itself in a tip on hover', async () => {
    const line = { id: 't', tool: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }
    render(<LineSettings target={{ kind: 'draw', id: 't' }} drawings={[line]} onUpdateDrawing={vi.fn()} />)
    const reset = document.querySelector('[aria-label="Reset to defaults"]')
    fireEvent.mouseEnter(reset)
    expect(await screen.findByText('Reset to defaults', { selector: ':not(button)' })).toBeInTheDocument()
  })
})

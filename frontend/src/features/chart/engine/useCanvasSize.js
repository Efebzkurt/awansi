// The canvas's size, and the number that says it has to be painted again.
//
// Both are about the canvas as an element rather than about the chart on it:
// how big the wrapper is, and whether the browser has emptied the backing store
// behind our back. Out of Chart.jsx so that file starts at the chart.

import { useEffect, useCallback, useRef, useState, useLayoutEffect } from 'react'

export function useCanvasSize(wrapRef, canvasRef) {
  const [size, setSize] = useState({ w: 900, h: 520 })

  // One number whose only job is to be a dependency of the paint.
  //
  // The canvas is painted in one effect and in no other place, and that effect
  // runs when its dependencies change. That is the right shape for a chart,
  // nothing repaints on a timer, but it means the picture is only ever as
  // fresh as the last thing React noticed, and there are two ways for a canvas
  // to go blank without React noticing either.
  //
  // The browser is allowed to throw a 2D backing store away when it is short of
  // memory, and Chrome does. The canvas is cleared, no error is raised, and the
  // component's state is exactly what it was, so nothing repaints: the pane sits
  // black over a price that is still ticking in the header beside it, until the
  // first wheel or drag changes the view and brings the whole picture back. That
  // is the bug this is here for, and it is worst on the machine least able to
  // afford it.
  //
  // A tab coming back to the foreground is the other one, and the same fix
  // covers it: the discard usually happens while the tab is hidden, and the
  // event that says it happened may arrive before anyone is looking.
  const [repaint, setRepaint] = useState(0)

  // Measure the wrapper directly after every render, and keep a ResizeObserver
  // for the resizes that do not come with one.
  //
  // The observer alone is not enough. It delivers inside the browser's
  // rendering steps, and when those are throttled, a backgrounded window, an
  // automated one, or a document where some other observer tripped the
  // resize-loop guard, it silently never fires. The failure is not a crash:
  // the canvas simply keeps whatever size the state was initialised with,
  // draws past the bottom of its pane, and leaves dead space where the axis
  // should be. Reading clientWidth/clientHeight here costs one layout read on
  // a component that already re-renders with the feed, and it cannot be
  // starved.
  //
  // An unchanged size is compared against a ref and never reaches setSize at
  // all. Handing React the same size through an updater is not enough to stop
  // this looping: React only drops a same-value update before rendering when
  // the component has nothing else queued. Two fast clicks with a drawing tool
  // leave a mousemove's update to the shape still queued, so every commit's
  // setSize forced a render, that render replayed the queued update into a
  // fresh object, the fresh object committed, and this ran again. Fifty of those
  // and React gave up with error #185, and the terminal went to its crash page.
  const sizeRef = useRef(size)
  const measure = useCallback(() => {
    const el = wrapRef.current
    if (!el) return
    const w = Math.max(160, el.clientWidth)
    const h = Math.max(90, el.clientHeight)
    const s = sizeRef.current
    if (s.w === w && s.h === h) return
    sizeRef.current = { w, h }
    setSize(sizeRef.current)
  }, [wrapRef])

  useLayoutEffect(measure)

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure, wrapRef])

  // Getting the picture back after the browser has taken it away.
  //
  // preventDefault on contextlost is not a formality: without it the browser is
  // entitled to leave the context lost for good, and with it the context is
  // restored and contextrestored follows. The repaint goes on that rather than
  // on the loss, because a context that is still lost cannot be drawn into,
  // painting on the way down would only throw the picture away a second time.
  //
  // visibilitychange covers the case where the loss happened while the tab was
  // hidden and the restore landed with nobody watching. Repainting a chart that
  // was fine costs one frame, and it is paid only when a tab is brought back.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const held = (e) => e.preventDefault()
    const back = () => setRepaint((n) => n + 1)
    const woke = () => { if (!document.hidden) back() }
    canvas.addEventListener('contextlost', held)
    canvas.addEventListener('contextrestored', back)
    document.addEventListener('visibilitychange', woke)
    // A window coming back to the front does not always change document.hidden,
    // and a page restored from the back/forward cache changes nothing at all.
    window.addEventListener('focus', back)
    window.addEventListener('pageshow', back)
    return () => {
      canvas.removeEventListener('contextlost', held)
      canvas.removeEventListener('contextrestored', back)
      document.removeEventListener('visibilitychange', woke)
      window.removeEventListener('focus', back)
      window.removeEventListener('pageshow', back)
    }
  }, [canvasRef])

  // The one that does not wait to be told.
  //
  // Everything above is a browser event we are trusting to arrive, and a chart
  // that went black stayed black: the canvas had been emptied under it, the
  // series was still whole, and nothing re-rendered this component, so the
  // paint effect never ran again. It came back the moment a pointer touched the
  // pane, which is the shape of the bug, not a fix for it. A chart with a
  // position on it is the last thing on this screen that should need waking up
  // by hand.
  //
  // So the picture is redrawn on its own every couple of seconds. It is not
  // free and it is not close to expensive either: a chart with a live market
  // under it already paints many times a second, and this only ever adds frames
  // to one that has gone quiet, which is exactly the chart at risk. Paused
  // while the tab is hidden, where no amount of painting is worth anything and
  // the browser is most likely to take the canvas away in the first place.
  //
  // A guard rather than a diagnosis. What empties the canvas is the browser
  // reclaiming a backing store it did not tell us it had reclaimed, and there
  // is no event this can subscribe to that is known to always fire.
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) setRepaint((n) => n + 1)
    }, 2000)
    return () => clearInterval(t)
  }, [])

  return { size, repaint }
}

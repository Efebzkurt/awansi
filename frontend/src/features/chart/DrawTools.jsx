import { TOOLS } from './lib/drawings.js'
import { Tip, useTips } from '../../shared/ui/Tip.jsx'
import { Icon } from '../../shared/ui/Icons.jsx'

// The drawing rail, down the left edge of the terminal.
//
// One rail for the whole window rather than one per pane. The tool you have picked is
// a mode your hand is in, not a property of a chart, with four panes on screen, four
// copies of the same eight buttons would be sixteen buttons of furniture asking you to
// remember which one you last clicked. The tool applies to whichever chart you draw
// in, which is the same rule TradingView uses and the same rule the order ticket here
// already follows.
//
// The icons are drawn rather than lettered because the rail is 34px wide and these are
// shapes with no good names, "ray" and "trend line" are the same two words to anyone
// who has not used a charting platform, and both are obvious as a picture.
//
// Only tools and the switches about drawings. The colours, of the indicators
// and the marks as well as of the candles, are the chart theme's, on the chart
// widget's tab, where the chart they set is chosen. See ChartTheme.
export default function DrawTools({
  tool, onTool, magnet, onMagnet, visible, onVisible, scope = 'own', onScope,
  count, onClear,
}) {
  const [tip, tipFor] = useTips()

  return (
    <div className="rail">
    {/* Above the rail rather than in it. The tools scroll on a short window,
        `.draw-rail` has its own overflow, and a menu opening sideways out of a
        scroller is a menu that gets clipped by it. */}
    <nav className="draw-rail" aria-label="drawing tools">
      {TOOLS.filter((t) => t.rail !== false).map((t) => (
        <button
          key={t.id}
          className={`dt ${tool === t.id ? 'on' : ''}`}
          onClick={() => onTool(t.id)}
          {...tipFor(t.label, t.key)}
          aria-label={t.label}
          aria-pressed={tool === t.id}
        >
          <Icon id={t.id} />
        </button>
      ))}

      <div className="dt-sep" />

      <button
        className={`dt ${magnet ? 'on' : ''}`}
        onClick={() => onMagnet(!magnet)}
        {...tipFor('Magnet: snap anchors to the nearest open, high, low or close')}
        aria-pressed={magnet}
      >
        <Icon id="magnet" />
      </button>
      {/* Where the next drawing will show. Beside the magnet and the eye because
          all three are about how drawings behave rather than about which tool is
          in hand, and next to the eye in particular, since both answer "why
          can I not see that line".

          A drawing belongs to the chart it was made on unless this says
          otherwise, which is the rule the indicators already follow. Lit, it is
          the older behaviour: an anchor is a time and a price, so one level is
          the same level at every resolution, and a level worth drawing once is
          worth seeing on all three.

          A pencil for one chart and a pencil with a plus for the rest of
          them. It is the drawing itself rather than a metaphor for how many
          copies exist, which is what the three glyphs before it were: a chain
          link says two things are related without showing what happens, two
          sheets say copy, the clipboard kind, an action this button does not
          perform, and a stack of boxes reads as a second rectangle tool.

          It says "new" because it means it. Flipping this does not reach back
          and rearrange work that is already on the charts, each drawing keeps
          the answer it was made with.

          The tip states where the drawings go rather than naming the click.
          The eye below names its click because hiding and showing are the same
          control either way round; this one has two settings a reader has to
          tell apart, and the shorter sentence is the one that says which is on. */}
      <button
        className={`dt ${scope === 'all' ? 'on' : ''}`}
        onClick={() => onScope?.(scope === 'all' ? 'own' : 'all')}
        {...tipFor(scope === 'all'
          ? 'Drawings applied to all charts of this pair'
          : 'Drawings applied to one chart only')}
        aria-label={scope === 'all'
          ? 'Drawings applied to all charts of this pair'
          : 'Drawings applied to one chart only'}
        aria-pressed={scope === 'all'}
      >
        <Icon id={scope === 'all' ? 'pencilPlus' : 'pencil'} />
      </button>
      <button
        className={`dt ${visible ? '' : 'off'}`}
        onClick={() => onVisible(!visible)}
        {...tipFor(visible ? 'Hide drawings' : 'Show drawings')}
        aria-pressed={!visible}
      >
        <Icon id={visible ? 'eye' : 'eyeOff'} />
      </button>
      <button
        className="dt danger"
        onClick={onClear}
        disabled={!count}
        {...tipFor(count ? `Remove all ${count} drawings on this symbol` : 'Nothing drawn')}
      >
        <Icon id="trash" />
      </button>
    </nav>

    <Tip tip={tip} />
    </div>
  )
}

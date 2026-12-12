// The charts, in whatever arrangement is chosen.
//
// One ChartPane per pane, and the arrangement is CSS: the grid class carries
// the layout and each pane fills a cell. What this file is for is the wiring,
// which of the terminal's many callbacks each chart gets, and which of them are
// aimed at the pane that was clicked rather than at all of them.
//
// It takes a lot of props and that is the honest shape of it. Most are
// per-pane, a chart's own series, its own indicators, its own colours, and
// the handful that are identical everywhere are one hop from App.jsx rather
// than three, which is what pulling this out was for. A context here would hide
// the difference between the two kinds and buy nothing.

import ChartPane from './ChartPane.jsx'
import { mkey } from '../market/keys.js'
import { paletteKey } from './lib/theme.js'
import { bordersOf, rowGripTop, rowTracksFor, tracksFor, usePaneSplit } from './lib/panesplit.js'
import { chartKind } from './lib/useDrawings.js'
import { TOOLS } from './lib/drawings.js'
import { useSoloPane } from './lib/solo.js'
import { usePaneSwap } from './lib/paneswap.js'

// The empty list, shared, so a pane with nothing resting on it does not hand
// back a new array on every render.
const NO_RESTING = []

// What a style field is called in the question that offers it to the rest.
const FIELD_WORDS = { colour: 'colour', width: 'thickness', priceTag: 'price on the scale' }

export default function ChartGrid({
  // The arrangement and which chart the ticket is pointed at.
  layout, layoutId, panes, active, setActiveId, updatePane, closePane,
  // Two charts traded places, by pane id: one carried by its bar onto
  // another's. See usePaneSwap.
  swapPanes,
  // The charts the theme panel is setting while it is open, by slot.
  themeSlots = null,
  // Told which pane the pointer is over, and null when it leaves them all.
  onHoverPane,
  // Whether the chart widget fills the screen. Each chart then has a full
  // screen button of its own, see useSoloPane.
  fullScreen = false,
  // What each chart draws.
  seriesByPane, quotesBySym, fundingBySym, statusBySym, instBySym,
  sessionBySym, watch, loadOlder,
  // Each market's move over the last 24 hours, off the same rows the watchlist
  // reads. Every charted market is on that list, see useSeries' watched.
  tickersBySym,
  // What each chart is set to draw it in.
  indicatorsFor, setPaneIndicators, turnIndicatorOff, patchIndicator, coloursFor,
  // The position's levels pressed off on each chart, kept per chart.
  hiddenLevelsFor, setPaneHiddenLevels,
  // A prop challenge's loss room, while the account is one. See features/propr.
  lossRoom = null,
  // The drawing rail's state, which is the window's rather than the pane's.
  tool, toolStyle, magnet, showDrawings, drawingsOn, addDrawing, updateDrawing,
  removeDrawing, onToolDone, onTool, copyDrawing, copiedFor,
  restyleAll, othersLike,
  // The account, and what a gesture on a chart does to it.
  account, me, activeSymbol, activePrice, sizeUsd, arm, fireArmed,
  hoveredOrder, lonePosition,
  positionOn, stagedOn, restingOnChart,
  commitLevel, moveEntry, dropLevel, cancelEntry, clearProtection, flattenSymbol,
  focusOrder, addLevels, sendAdded, discardAdded, sendLevelAt,
  stageAmount, stageRisk,
  resizeToRisk, resizeToAmount,
  // Buttons for each pane's strip, before Follow: the phone's chart theme,
  // which has no chart widget tab to sit on.
  paneTools = null,
}) {
  // The borders between the panes, dragged the way the ladder's edge is. The
  // class still carries the arrangement; this only moves where it divides.
  //
  // One chart alone on a full screen has no borders to divide and nothing to
  // drag: the fractions are left off rather than overridden in the
  // stylesheet, because they arrive as an inline style and a rule cannot
  // outrank one. The split itself is untouched and comes back with the rest.
  const solo = useSoloPane(fullScreen, panes)
  // A chart carried by its bar onto another's trades places with it. Not
  // with one chart, nor with one alone on a full screen.
  const swap = usePaneSwap({ enabled: !!swapPanes && panes.length > 1 && !solo.id, onSwap: swapPanes })
  const borders = solo.id ? { x: false, rows: [] } : bordersOf(layout)
  const split = usePaneSplit(layoutId)
  const tracks = {}
  if (borders.x) tracks.gridTemplateColumns = tracksFor(split.x)
  const rowTracks = rowTracksFor(borders.rows, split)
  if (rowTracks.tracks) tracks.gridTemplateRows = rowTracks.tracks
  // The other column's row border, where there is one: a grip let go near it
  // is put level with it.
  const otherRow = (key) => (borders.rows.length > 1 ? split[key === 'y' ? 'yl' : 'y'] : null)
  // Where a grip on a run of columns starts and stops across the grid. The
  // column border sits (100% - 1px) times its fraction in.
  const colEdge = `(100% - 1px) * ${split.x}`
  const rowGripSpan = ({ from, to }) => ({
    left: from === 0 ? 0 : `calc(${colEdge} + 1px)`,
    right: to === 2 ? 0 : `calc(100% - ${colEdge})`,
  })

  // Asked, not done: a horizontal made thick is usually every horizontal
  // wanted thick, and sometimes the one line that matters. A toast rather than
  // a dialog, so the answer no is doing nothing. Not asked when there is no
  // other line it would change.
  const offerRestyle = (symbol, d, fields) => {
    const n = othersLike?.(symbol, d, fields) ?? 0
    if (!n || !restyleAll) return
    const tool = TOOLS.find((t) => t.id === d.tool)?.label || 'drawing'
    const what = fields.map((f) => FIELD_WORDS[f] || f).join(' and ')
    account.toast({
      key: `restyle-${symbol}-${d.tool}`,
      kind: 'note',
      title: `Apply to every ${tool}?`,
      detail: `The same ${what} on the ${n === 1 ? 'other one' : `${n} others`} on ${symbol}, on every chart.`,
      action: { label: 'Apply', onClick: () => restyleAll(symbol, d, fields) },
    })
  }

  return (
      <div
        ref={split.gridRef}
        className={`grid layout-${solo.id ? 'single' : layoutId}${solo.id ? ' soloing' : ''}${swap.carry ? ' carrying' : ''}${rowTracks.step ? ` rows-step-${rowTracks.step}` : ''}${split.dragging ? ` splitting splitting-${split.dragging === 'x' ? 'x' : 'y'}` : ''}`}
        style={tracks}
      >
        {panes.map((p, i) => (
          <ChartPane
            key={p.id}
            pane={{ ...p, priceDp: instBySym[p.symbol]?.price_dp ?? 1,
                   tickSize: instBySym[p.symbol]?.tick_size ?? 0,
                   stepSize: instBySym[p.symbol]?.step_size ?? 0 }}
            series={seriesByPane[p.id]}
            quote={quotesBySym[mkey(account.venue, p.symbol)]}
            /* What holding this perpetual costs, beside its price. Public
               market data, so it is drawn signed out as well. */
            funding={fundingBySym[mkey(account.venue, p.symbol)]}
            change={tickersBySym?.[p.symbol]?.change_pct}
            session={sessionBySym[mkey(account.venue, p.symbol)]}
            onLoadOlder={() => loadOlder(p.id)}
            venue={account.venue}
            status={statusBySym[mkey(account.venue, p.symbol)]}
            /* The exchange's position on this market, or the order resting to
               open one. There is no other kind now. */
            /* The plan first, then what the exchange is holding. Both are
               drawn the same way, and only one of them can be on a market
               at a time: staging is refused where an order rests, by the
               same rule the server enforces on placing. */
            position={stagedOn(account.venue, p.symbol)
              || positionOn(account.venue, p.symbol)}
            /* Everything else waiting on this market. The line above draws one
               of them in full; these are the rest, which used to be drawn
               nowhere at all. The one already carrying the lines is dropped so
               it is not marked twice. */
            resting={
              // Everything else waiting on this market, unless one position
              // is being worked on here, in which case there is nothing else:
              // the two lines left on the chart are its target and its stop,
              // and they are the two being dragged.
              lonePosition
                && lonePosition.venue === account.venue
                && lonePosition.symbol === p.symbol
                ? NO_RESTING
                : restingOnChart(account.venue, p.symbol, seriesByPane[p.id])
            }
            highlightID={hoveredOrder}
            /* What a level is worth, in money.
               The exchange's own size where there is a real position, and
               otherwise the size typed into the ticket, so the figure
               answers "what would this trade make" before it is placed as
               well as after. Zero means no size is known and the chart says
               nothing rather than guessing one. */
            positionQty={
              // Whatever the chart is drawing, sized the way it is really
              // sized. A plan carries the notional the ticket gave it, an
              // order resting at the venue carries the quantity the venue is
              // holding, and a filled position carries what it filled.
              //
              // The middle one used to be missed. This read the staged plan,
              // then account.positions, which holds filled positions and
              // knows nothing about resting orders, and then fell through to
              // the ticket's size box. So the target on an order already at
              // the exchange said what the number typed in the ticket would
              // have won, not what that order will win, and retyping that
              // figure resized the order to match a size it never had. Type 8
              // over a 0.8 that belonged to the ticket and the order goes to
              // whatever 8 implies, which is smaller whenever the resting
              // order was the bigger of the two.
              (stagedOn(account.venue, p.symbol)
                || positionOn(account.venue, p.symbol))?.qty
              // Nothing on the chart at all: the ticket's size, so the levels
              // answer "what would this trade make" before it is placed as
              // well as after. It is in USDT, and the chart needs base units.
              || (p.symbol === activeSymbol && activePrice > 0
                ? (Number(sizeUsd) || 0) / activePrice
                : 0)
            }
            quoteAsset={instBySym[p.symbol]?.quote || 'USDC'}
            lossRoom={lossRoom}
            /* Delete on a selected position no longer throws away a drawing
               of one, there is no such thing now. It takes the protection
               off, which is an order, and says so before it does. */
            onDiscardPosition={() => clearProtection(p.symbol)}
            /* One level off, the other left where it is. */
            onDropLevel={(which) => dropLevel(p.symbol, which)}
            /* And the entry itself, on anything that has not filled. */
            onCommitEntry={(price) => moveEntry(p.symbol, price)}
            /* The cross on a resting order: off the book, not out of the way. */
            onCancelOrder={() => cancelEntry(p.symbol)}
            /* At the book's price or at the market's, whichever the menu was
               asked for. Undefined venue is this account's, and the close is
               the whole position, see the menu for why it takes no share. */
            onFlatten={(how) => flattenSymbol(p.symbol, undefined, how)}
            /* A target or a stop added from the line: drawn, not sent, proposed
               from this pane's own series. Sent from the level's menu or the
               gear, like a plan is sent by its own click. */
            onAddLevels={(which) => addLevels(p.symbol, which, seriesByPane[p.id])}
            onSendLevels={(which) => sendAdded(p.symbol, which)}
            onDiscardLevels={() => discardAdded(p.symbol)}
            /* One level that followed the cursor, sent where a right click was. */
            onSendLevelAt={(which, price) => sendLevelAt(p.symbol, which, price)}
            /* A stub clicked on this pane's axis takes the lines. Per market,
               so the choice made on one chart is not the choice on another. */
            onFocusOrder={(id) => focusOrder(account.venue, p.symbol, id)}
            /* A plan's level or an order's, refused alike on the wrong side. */
            onCommitLevel={(which, price) => commitLevel(p.symbol, which, price)}
            /* Retyping what a level is worth resizes the order under it, and
               retyping what the entry is worth sets the amount outright. */
            onNotice={(msg) => account.notice(msg)}
            onResize={(which, money) => {
              const planned = stagedOn(account.venue, p.symbol)
              if (which === 'entry') {
                return planned ? stageAmount(money) : resizeToAmount(p.symbol, money)
              }
              return planned ? stageRisk(which, money) : resizeToRisk(p.symbol, which, money)
            }}
            /* A press points the ticket and the rail at this chart. Nothing
               marks it: the book has its own pair now, and a border that
               lit up on every click read as a selection with nothing in it. */
            onActivate={() => setActiveId(p.id)}
            onHover={(over) => onHoverPane?.(over ? p.id : null)}
            /* Outlined while the theme panel is setting this chart. */
            theming={!!themeSlots?.includes(i)}
            onChangeSymbol={(s) => updatePane(p.id, { symbol: s })}
            onChangeTf={(t) => updatePane(p.id, { tf: t })}
            /* Not on the chart alone on the screen: closing it there would
               take the screen's whole content away, the way the widget's own
               close is put away while it is full screen. */
            onClose={panes.length > 1 && !solo.id ? () => closePane(p.id) : null}
            /* Carried by its bar onto another chart's, the two trade places. */
            onCarry={swapPanes && panes.length > 1 && !solo.id ? swap.press(p.id) : null}
            carried={swap.carry?.from === p.id}
            dropHere={swap.carry?.over === p.id}
            solo={solo.id === p.id}
            onSolo={solo.can ? () => solo.toggle(p.id) : null}
            tools={paneTools}
            /* Armed entry shows on the pane the ticket is pointed at, so the
               keystroke and the buttons cannot describe different markets. */
            arm={p.id === active?.id ? arm : null}
            /* fire, not openAt. Everything that opens a position goes through
               the one gate, so a click on the chart means in LIVE what the
               same click means from the ticket: an order to the exchange. The
               hook's wrapper rather than fire itself, so the click that spends
               a sticky arm also puts it down. */
            onFire={fireArmed}
            /* The canvas reads its colours out of a module-level object, which a
               dependency list cannot see into. This is the part of it a repaint has
               to watch. */
            themeKey={paletteKey(coloursFor(i))}
            palette={coloursFor(i)}
            /* Per pane. Two charts are usually two questions, price against
               an average here, RSI on the four-hour there, and one set for
               the window meant switching an indicator on switched it on
               everywhere, which is the one thing a second chart is for. */
            indicators={indicatorsFor(i)}
            onIndicators={(next) => setPaneIndicators(i, next)}
            onIndicatorOff={(key) => turnIndicatorOff(i, key)}
            onIndicatorPatch={(key, patch) => patchIndicator(i, key, patch)}
            /* Kept per chart like the indicators, and for as long: a level
               pressed off stays off for the next position on this chart. */
            hiddenLevels={hiddenLevelsFor?.(i)}
            onHiddenLevels={setPaneHiddenLevels ? (next) => setPaneHiddenLevels(i, next) : undefined}
            /* The same gate the palette is behind, and for the same reason:
               what is drawn on a chart is kept per pane on the account. What
               is already on stays on, this refuses the change, not the
               chart, which is the same line every other gate in here draws. */
            canIndicate={me.authed}
            onIndicatorsLocked={() => account.gate({ to: 'add indicators' })}
            /* The symbol picker opens on what you keep before what the venue
               happens to list. Passed down rather than read from storage in
               there: this is the list the panel beside it is editing, and two
               readers of the same key would disagree the moment one changed. */
            watchlist={watch}
            /* The rail is one control for every pane, so they all get the same
               tool and the same switches. The list is what differs: it belongs
               to the symbol this pane happens to be showing. */
            draw={{
              tool,
              style: toolStyle,
              magnet,
              visible: showDrawings,
              /* The slot as well as the symbol: a drawing made while the rail
                 was unlinked belongs to the chart it was drawn on. The slot
                 and not the timeframe, so the chart keeps its drawings when
                 its timeframe changes; the indicators are keyed the same way.
                 The kind of chart too, since time and range charts keep their
                 own drawings, read off the series on screen; see chartKind. */
              list: drawingsOn(p.symbol, i, chartKind(seriesByPane[p.id], p.tf)),
              onAdd: (d) => addDrawing(p.symbol, d, i, chartKind(seriesByPane[p.id], p.tf)),
              onUpdate: (d, gesture) => updateDrawing(p.symbol, d, gesture),
              /* Ctrl+C and Ctrl+V answer on the chart pressed last, and a
                 copy pastes only onto the market it was taken from. */
              active: p.id === active?.id,
              onCopy: (d) => copyDrawing?.(p.symbol, d),
              copied: () => copiedFor?.(p.symbol) ?? null,
              /* The slot again: with the rail on one chart, removing a shared
                 drawing takes it off this chart and leaves it on the others. */
              onRemove: (id) => removeDrawing(p.symbol, id, i),
              /* A drawing's style changed and kept: offer it to the pair's
                 other drawings of that tool, on every chart. */
              onRestyled: (d, fields) => offerRestyle(p.symbol, d, fields),
              onDone: onToolDone,
              onTool,
            }}
          />
        ))}
        {/* Centred on the one pixel of gap between the tracks, which sits
            (100% - 1px) times the fraction in from the edge. */}
        {borders.x && (
          <div
            className="pane-grip pane-grip-x"
            style={{ left: `calc((100% - 1px) * ${split.x} - 3px)` }}
            onMouseDown={(e) => split.onGrip('x', e)}
            onDoubleClick={() => split.onReset('x')}
            role="separator"
            aria-orientation="vertical"
          />
        )}
        {/* One per run of columns a row border crosses: the whole width in
            Two Down, each column on its own in Four, so the bottom right
            chart is made taller without the bottom left one. */}
        {borders.rows.map((row) => {
          const frac = split[row.key]
          const other = otherRow(row.key)
          return (
            <div
              key={row.key}
              className={`pane-grip pane-grip-y${split.dragging === row.key ? ' held' : ''}`}
              style={{
                top: rowGripTop(frac, rowTracks.step, other != null && frac > other),
                ...rowGripSpan(row),
              }}
              onMouseDown={(e) => split.onGrip(row.key, e, other)}
              onDoubleClick={() => split.onReset(row.key)}
              role="separator"
              aria-orientation="horizontal"
            />
          )
        })}
      </div>
  )
}

// Part of paintChart, see ../paint.js. Painted in the order paint.js calls
// these; nothing here decides anything.

import { T } from '../../lib/theme'
import { fmt } from '../../../../shared/lib/format.js'
import { carriedLevels, blendEntry } from '../../../ticket/position'
import { tag, inkOn, clamp, fmtSigned } from '../geometry.js'
import { captionY } from '../layout.js'
import { crisp } from '../../lib/crisp.js'
import { levelShown } from '../scalePills.js'
import { limitPrice } from '../../../propr/challenge.js'

export function paintOpenPosition(g, S) {
  const {
    plot,
    toY,
    priceW,
    dp,
    quoteAsset,
    position,
    positionQty,
    pickedLevel,
    entryDrag,
    levelDrag,
    crossZones = [],
    gearZones = [],
    hits,
    hiddenLevels,
    // A prop challenge's loss room, see lossRoom in features/propr.
    lossRoom = null,
  } = S

  // --- open position ---
  //
  // Over the candles, unlike the VWAP: the zones are the plan you are checking the
  // candles against, so they have to read as laid on top of them.
  if (position) {
    // While the entry is being carried it is drawn where the hand is, not
    // where the venue still has it. The number beside it moves too, because a
    // line that moves under a price that does not is two claims about one
    // level.
    const entryAt = entryDrag > 0 && position.pending ? entryDrag : position.entry
    const yEntry = toY(entryAt)
    // The price each level is at right now, which is where the hand has it if
    // the hand is on it, on whichever side of the entry that is. The wrong side
    // is refused when it is let go of, not while it is carried: see
    // carriedLevels. Everything below reads these rather than the position,
    // the line, the price beside it and what that price is worth, so a
    // level being carried cannot say one thing with its line and another with
    // its label.
    const { tp: tpAt, sl: slAt } = carriedLevels(position, levelDrag)
    const yTp = toY(tpAt)
    const ySl = toY(slAt)
    // Whether the exchange is holding these, or the chart is only proposing
    // them. A position with no stop is an ordinary state, it is what a
    // market order leaves behind, and the difference between "there is a
    // stop at 61,200" and "there could be one here" is the whole reason this
    // flag travels with the level rather than being inferred from a price.
    const tpSet = position.tp > 0 && position.tpSet !== false
    const slSet = position.sl > 0 && position.slSet !== false
    // The entry is in one of three states and the chart says which without a
    // word: dotted and white while it is only proposed, solid and white once
    // the venue is holding it, solid and blue once it has filled and there is
    // money on. Read once here so the line, the box around its label, the label
    // itself and the tag on the axis cannot disagree about which state it is in.
    const entryColour = position.pending ? T.entry : T.entryFilled
    // A box says one thing until it is asked for more.
    //
    // Three levels each stating a name, a percentage, a sum of money and a
    // warning is four facts times three, laid over the candles, all of the
    // time, and at most one of those levels is the one being thought about.
    // What a glance actually wants off a chart with a trade on it is what the
    // trade is worth, so that is what a shut box says and nothing else. The
    // rest is a click away, on the line itself, and a click is what the hand
    // was already doing to pick a level up.
    //
    // The same click that thickens the line opens the box on it, because they
    // are the same idea, "this one", and giving the box its own affordance
    // would be a second way to say a thing already said.
    const opened = (which) => pickedLevel === which
    // Whether a level is drawn on this chart. One pressed off on its pill in
    // the strip loses its line, its box and its price on the axis here, and
    // keeps them on every other chart. See POSITION_PILLS.
    const shows = (which) => levelShown(hiddenLevels, which)

    // A level in the hand is grey.
    //
    // Green and red on this chart mean a target and a stop that exist, levels
    // an exchange is holding, or ones the chart is proposing at a price. A level
    // being carried is neither: it is at whatever price the mouse is at, which
    // is a price nobody has chosen yet and which will be a different price a
    // frame from now. Draining the colour out of it for as long as it is moving
    // says that plainly, and it comes back the instant the level is let go of
    // and becomes a price again.
    //
    // Grey rather than dimmed, because dimming is what a finished trade is drawn
    // in and a level being placed is the opposite of finished.
    const inHand = (which, colour) => (levelDrag?.which === which ? T.dim : colour)
    const tpColour = inHand('tp', T.bid)
    const slColour = inHand('sl', T.ask)

    // The size moves with the entry on a plan. A plan is a notional, what the
    // ticket said to spend, so a lower entry buys more of the instrument, and
    // that is what the plan will be when this is let go of. A resting order is
    // a quantity the venue is holding and moving its price does not touch it,
    // which is why only one of the two is scaled.
    const qtyAt = position.staged && entryAt > 0 && position.entry > 0
      ? (positionQty * position.entry) / entryAt
      : positionQty

    // The estimated liquidation moves with the hand too. It was measured from
    // the entry as last let go of, so a plan dragged a long way sat beside a
    // liquidation price for a trade it no longer was until the button came up.
    // `liqAt` is the same estimate asked at another entry and size; a position
    // the venue holds has no such thing, its figure is the venue's.
    const liq = entryDrag > 0 && position.pending && position.liqAt
      ? position.liqAt(entryAt, qtyAt)
      : position.liq
    const yLiq = liq > 0 ? toY(liq) : null

    g.save()
    // Clipped, or a level dragged off-screen paints over the axes.
    g.beginPath()
    g.rect(plot.x, plot.y, plot.w, plot.h)
    g.clip()

    // Three lines and nothing between them. Filled zones read as the trade rather
    // than as levels on it, and the candles are what the levels are there to be
    // read against, they should not be sitting behind tinted glass.
    // `picked` thickens the one line that has been clicked.
    //
    // A level is a thing you can act on, drag it, retype what it is worth,
    // take it off, and until this there was no way to see which one the next
    // keystroke would act on. Two pixels rather than a highlight or a glow:
    // the line is already the strongest mark on the chart at that price, and
    // what is wanted is "this one", not attention.
    const rule = (y, colour, dashed, picked) => {
      g.save()
      if (dashed) g.setLineDash([5, 4])
      g.strokeStyle = colour
      const c = crisp(g, y, picked ? 2 : 1)
      g.lineWidth = c.width
      g.beginPath()
      g.moveTo(plot.x, c.at)
      g.lineTo(plot.x + plot.w, c.at)
      g.stroke()
      g.restore()
    }
    // Dotted while nothing has been sent, solid the moment the venue has it,
    // the same rule the target and the stop are drawn under, and the reason it
    // is the same rule is that it is the same question. A dash on this chart
    // asks "have you sent this?", not "has it filled?"; those are different
    // facts and drawing one in the other's language is how an order that is
    // resting at an exchange comes to look like one that is not.
    //
    // What filling changes is the colour, not the dash. A line that went from
    // dotted to solid on the fill would spend the dash on a distinction the
    // colour already makes, and leave a live order looking like a draft for as
    // long as it waited.

    // The size and the average, both measured from where the entry is being
    // carried to rather than from where it still rests.
    //
    // Worked out before anything is drawn, because the blended line below is
    // drawn from them and a const cannot be read above where it is declared.
    // These sat under the drawing, beside the other figures they feed, and
    // every paint with a position on it threw before it drew a pixel.
    //
    // They are the answer to "what is this trade worth", and while an entry is
    // being dragged that answer is changing, that is most of the reason to
    // drag it. Reading them off position.entry left the target and the stop
    // stating what the trade would have been worth from a price the hand had
    // already left, and they snapped to the truth on release. Three lines
    // moving and two numbers standing still is the chart disagreeing with
    // itself. The size moves with it on a plan; see qtyAt above.

    // Where the entry goes if this order fills into a position already open,
    // and what will be held once it does.
    //
    // Blended here rather than upstream so it tracks the hand: the projection
    // is a function of the order's price, so an entry being dragged carries
    // this line with it and the two never disagree about which fill they
    // describe.
    //
    // Zero whenever this order opens the position rather than adding to it,
    // which is the ordinary case and the one where the entry line already says
    // everything there is to say.
    const held = position.addsTo
    const blendAt = held ? blendEntry(held.qty, held.entry, qtyAt, entryAt) : 0
    const heldAfter = held ? held.qty + qtyAt : qtyAt

    // Where the entry ends up once this order fills into what is already open.
    //
    // The line that survives. The entry drawn below is this order's own price
    // and it dies on the fill; this one is the position's, and without it the
    // chart has to move the surviving line to a price the reader was never
    // shown. Short 1 at 100,000, aim 1 more at 102,000, and the answer is
    // 101,000: drawn now, in the place it will be solid in a moment.
    //
    // Dashed for the reason everything dashed here is dashed: the exchange is
    // not holding it. A limit that only half fills lands somewhere else, so
    // this is a projection and has to read as one.
    //
    // First, so that three lines in the same few pixels leave the two that can
    // be taken hold of on top. This one cannot: there is nothing to drag it
    // to, it is where the arithmetic puts it.
    if (blendAt > 0 && shows('entry')) rule(toY(blendAt), entryColour, true)
    if (shows('entry')) rule(yEntry, entryColour, !!position.staged, opened('entry'))
    // Dashed means proposed. Solid means the exchange has the order: the
    // level and the claim it makes are drawn differently because they are
    // different claims, and a chart that draws them alike is the thing this
    // terminal exists not to be.
    if (position.tp > 0 && shows('tp')) rule(yTp, tpColour, !tpSet, opened('tp'))
    if (position.sl > 0 && shows('sl')) rule(ySl, slColour, !slSet, opened('sl'))
    // The price the venue takes the position away at. Its own line because it
    // is the only one on this chart that is not a decision, it is what
    // happens if nothing is decided.
    if (yLiq != null) rule(yLiq, T.liq, true)

    // Measured from where the entry is going, not from where this one order
    // happens to be aimed.
    //
    // After the fill there is one position at one averaged price, and the
    // target and the stop are held against the whole of it. So "what is this
    // trade worth" has to be answered from the average, or the chart states a
    // reward to risk before the order is sent and a different one after,
    // without the levels or the market having moved at all.
    const valueAt = blendAt > 0 ? blendAt : entryAt
    const valueQty = blendAt > 0 ? heldAfter : qtyAt
    const pct = (level) => ((level - valueAt) / valueAt) * 100

    // Where a prop challenge fails this trade, when that is before its stop.
    //
    // The stop says what it costs from the entry, and a Propr challenge ends
    // at a loss of its own, today's limit or the max drawdown, whichever is
    // nearer. A stop costing 62 with 40 left today is a stop the account never
    // reaches: the challenge is gone first. So the price that happens at is
    // drawn, in liquidation's colour because it is the same kind of level,
    // where the account is taken away if nothing else is decided, and the
    // stop's box says it is past it. Only when it comes first: a limit beyond
    // the stop is one the stop already keeps you from.
    const limitAt = limitPrice(lossRoom, position.side, valueAt, valueQty)
    const pastLimit = (at) => limitAt > 0 && at > 0 && (position.side === 'long' ? at < limitAt : at > limitAt)
    const showLimit = limitAt > 0 && (!(position.sl > 0) || pastLimit(slAt))
    if (showLimit) rule(toY(limitAt), T.liq, true)

    // What hitting that level is actually worth.
    //
    // Percent describes the shape of the trade; it does not answer "how much
    // money". Shown only when a size is known, from the position the
    // exchange reports, or from the size typed into the ticket, because a
    // figure derived from a size nobody chose would be a number that looks
    // like a fact and is a guess.
    const money = (level) => {
      if (!(valueQty > 0)) return ''
      const dir = position.side === 'long' ? 1 : -1
      const v = (level - valueAt) * dir * valueQty
      return `  ${fmtSigned(v, 2)} ${quoteAsset}`
    }
    // Where each box was drawn, so that a click can find the one it landed on.
    //
    // Measured at paint time rather than guessed at in the handler: the text is
    // laid out by the canvas in whatever font it actually resolved, and a hitbox
    // computed from a character count would be wrong on the one machine whose
    // font is not the one this was written on.
    hits.current = {}
    // Bare text over the candles, for the one level that is not a decision.
    //
    // The entry, the target and the stop are things you act on, and they are
    // drawn in boxes you can take hold of. Liquidation is not: it is where the
    // venue takes the position away, there is nothing to drag it to and nothing
    // to retype, so it stays as a label above its line and carries no hitbox.
    const caption = (y, colour, text) => {
      // Nudged inside the plot so a level dragged to the very edge keeps its
      // label, and nothing for a level off the chart. See captionY.
      const ly = captionY(y, plot)
      if (ly == null) return
      g.fillStyle = colour
      g.textAlign = 'left'
      g.fillText(text, plot.x + 10, ly)
    }
    // The same box the strip that arms an order is drawn in, for a level that
    // is already on the chart.
    //
    // A level says two things, which one it is and what reaching it is worth,
    // and said as bare text over the candles both ran into whatever happened
    // to be behind them. The arm strip solved that once already: the panel
    // colour behind, one hairline around it, and the colours picked per clause.
    // These borrow it rather than inventing a second answer to the same
    // question.
    //
    // Where the level *is* is not in here. It is on the price axis, in the same
    // filled tag the last price and the crosshair get, because that is the one
    // place on this chart where a price can be read against every other price
    // rather than only against itself. A number floating over the candles says
    // "61,200"; the same number on the axis says how far above the market it
    // is, and that is the question being asked while a stop is dragged.
    //
    // Centred on the line rather than sitting above it. A box above the line is
    // an annotation about a level; a box the line runs into is the level, and at
    // three levels a few pixels apart the older arrangement made you work out
    // which caption went with which rule. The panel fill covers the few pixels
    // of rule behind it, which is the cost, and the line continues out of the
    // right edge of the box across the rest of the plot.
    //
    // Text arrives in pieces rather than as one string, because the strip this
    // is copied from is a row of separately coloured spans and a single
    // fillText cannot be one. The gap between them is the gap it leaves.
    //
    // The hairline is the level's own colour rather than the panel border every
    // other box on this chart is outlined in. A box at the left end of a green
    // line, outlined in grey, is a second object sitting beside the line; in the
    // line's colour it is the near end of it. That reading is worth most on a
    // level nothing has been sent for, where the box is the thing under the hand
    // and the line is what it is being dragged along.
    // Tight around the text.
    //
    // These were the arm strip's own measurements, 18 high with 8 either side
    // of the words, which are right for a strip that appears once, at the
    // pointer, while an order is being armed. Three of them standing on the
    // candles all session is a different job: the box is chrome around a figure,
    // and every pixel of it is a pixel of chart. Down to 15 and 6, which is the
    // smallest the 11px text can sit in and still have air around it.
    const PILL_GAP = 4
    const PILL_PAD = 6
    // The room a cross takes at the right-hand end of the box that has one.
    //
    // Reserved rather than drawn over: the cross is an HTML button, so that it
    // The cross gets a box of its own, square, the height of the pill, sitting
    // just off its right edge.
    //
    // It was a slot reserved inside the pill, and inside is the wrong place for
    // it twice over. The pill is one reading, a level and what reaching it is
    // worth, and a button in the middle of that reading breaks it in half; and
    // a slot at the right-hand end of a filled block has the block's own border
    // for a right margin, so the cross sat hard against the edge with air on
    // one side only and read as knocked out of true.
    //
    // Its own square, in the same colour, a hairline of gap between them. Two
    // boxes that plainly belong together: one says what the level is, the other
    // takes it off.
    const CROSS_W = 15
    const CROSS_GAP = 3
    const pill = (y, parts, zone, colour) => {
      const bits = parts.filter((b) => b && b.t)
      const widths = bits.map((b) => g.measureText(b.t).width)
      const crossed = Boolean(zone) && crossZones.includes(zone)
      const geared = Boolean(zone) && gearZones.includes(zone)
      const w = Math.ceil(widths.reduce((a, b) => a + b, 0)
        + PILL_GAP * (bits.length - 1)) + PILL_PAD * 2
      const h = 15
      // Nothing at all for a level that is not on this chart.
      //
      // The clamp below keeps a box whole when its line is a few pixels from the
      // edge, which is right. What it did to a level scrolled clean off the top
      // was park the box against the ceiling and leave it there: an order at
      // 79,010 on a chart showing 77,650 to 78,600 drew a solid block in the
      // corner with no line under it, on every pane, saying a price that was
      // nowhere on screen. It was survivable while the box was faint text over
      // the candles. It is not survivable now that the box is a filled block of
      // the level's own colour.
      //
      // The same rule the axis tag already follows, and for the same reason: a
      // mark pinned to the edge is a claim that the level is at the edge, and it
      // is not, it is off the chart, which the chart says by not drawing it.
      // Scroll or zoom until the price is on screen and the whole level comes
      // back, line, box and tag together.
      //
      // No hitbox either, which falls out of returning before one is recorded: a
      // box nobody can see must not be a box a double click can land in.
      if (y < plot.y || y > plot.y + plot.h) return
      // Clamped so a level dragged to either edge of the plot keeps its box
      // whole, the way the bare caption was clamped before it.
      const cy = clamp(y, plot.y + h / 2 + 2, plot.y + plot.h - h / 2 - 2)
      const x = plot.x + 8
      const top = cy - h / 2

      g.save()
      g.beginPath()
      // Square corners, the same cut as the axis tag at the other end of this
      // line. The box was rounded and the tag never was, so one level was drawn
      // as two shapes; the rounding is what stood out, so the rounding goes.
      g.rect(x + 0.5, top + 0.5, w, h)
      // Filled in the level's own colour, and written in whichever ink that
      // colour takes.
      //
      // It was the panel shade with the level's colour as a hairline round it,
      // which is a box beside a line. The tag at the other end of the same line
      // has always been a solid block of that colour with inkOn deciding what
      // goes on top, so one level was drawn as two different kinds of object
      // depending on which end of it you looked at. This is that tag, at the
      // left edge, and the line now runs between two marks that match.
      //
      // One ink for everything inside. The clauses used to be coloured
      // separately, the name in the level's green, the money dimmed, which
      // works on a panel shade and cannot work here: green text on a green
      // block is nothing at all. What separated them is weight instead, which
      // is what the alpha on each clause is for.
      const ink = inkOn(colour || T.line)
      g.fillStyle = colour || T.line
      g.fill()
      g.strokeStyle = colour || T.line
      g.lineWidth = 1
      g.stroke()

      g.textAlign = 'left'
      g.fillStyle = ink
      let tx = x + PILL_PAD
      bits.forEach((b, k) => {
        g.globalAlpha = b.a ?? 1
        g.fillText(b.t, tx, cy)
        tx += widths[k] + PILL_GAP
      })
      g.restore()

      // The cross's own box, drawn the same way as the one beside it so the
      // two read as a pair rather than as a block with something stuck on it.
      // Empty here: what goes in it is an HTML button, so that it can carry a
      // tip and a label the way every other control in this terminal does.
      // The gear first and the cross after it, so the cross stays at the far
      // end of the run whether or not a gear is drawn.
      const gx = x + w + CROSS_GAP
      const cx = geared ? gx + CROSS_W + CROSS_GAP : gx
      if (crossed) {
        g.save()
        g.beginPath()
        g.rect(cx + 0.5, top + 0.5, CROSS_W, h)
        g.fillStyle = colour || T.line
        g.fill()
        g.strokeStyle = colour || T.line
        g.lineWidth = 1
        g.stroke()
        g.restore()
      }
      // The gear's box, one more square in the same run, before the cross.
      if (geared) {
        g.save()
        g.beginPath()
        g.rect(gx + 0.5, top + 0.5, CROSS_W, h)
        g.fillStyle = colour || T.line
        g.fill()
        g.strokeStyle = colour || T.line
        g.lineWidth = 1
        g.stroke()
        g.restore()
      }

      // The box, and the cross's box beside it. Measured here for the same
      // reason every other hitbox is: the text was laid out by the canvas in
      // the font it actually resolved, and a position computed from a character
      // count would be wrong on somebody else's machine. `ink` rides along
      // because the button is drawn on a block of the level's own colour, and
      // what shows on that colour is not something CSS can know.
      if (zone) {
        hits.current[zone] = {
          x, y: top, w, h,
          cross: crossed ? { x: cx, y: top, w: CROSS_W, h, ink } : null,
          gear: geared ? { x: gx, y: top, w: CROSS_W, h, ink } : null,
        }
      }
    }

    // The separator the arm strip puts between its clauses, for the same job
    // here: which level this is on one side of it, what reaching it is worth on
    // the other.
    const sep = { t: '·', a: 0.5 }

    // What the level is worth, on every level, sent or not.
    //
    // The percentage and the money used to appear only once the exchange was
    // holding the order, and an unsent level said "not sent, drag to place"
    // instead. That is backwards: while you are dragging a stop you are
    // choosing what it costs, and the moment the numbers matter most was the
    // one moment they were hidden. You could see what your stop was worth
    // only after you had already committed to it.
    //
    // Shut, that money is the whole box. It is the answer to the only question
    // a level is asked in passing, what does this one win me, what does that
    // one cost me, and the two things dropped to get there are both already
    // said elsewhere: which level this is, by the colour of the line the box
    // sits on, and the price, by the tag on the axis. The percentage follows the
    // money, fainter, because what a stop costs is asked as two questions at
    // once: how much, and how much of the trade.
    //
    // The fallback is the percentage, for a level with no size behind it yet.
    // A box whose one clause is an empty string is a box with nothing in it.
    //
    // "not sent" stays, shortened to the claim itself, and it stays in the shut
    // box too. An unsent level has to read as a proposal at a glance, the one
    // thing a person must never have to check is whether their stop is real,
    // so it is not a detail and does not go behind a click. The two figures it
    // was once paid for with are what came back instead. The dashes said "drag
    // to place" to a hand that was already dragging.
    //
    // Told apart by weight rather than by colour, now that the box is a block of
    // the level's own colour and everything in it is written in one ink: full
    // strength for what the level is and what reaching it is worth, faded for
    // the money after it, that figure follows from the percentage and from a
    // size chosen elsewhere, and fainter still for the separator.
    const clauses = (colour, name, at, set, open) => {
      const worth = money(at).trim()
      const rate = `${fmtSigned(pct(at), 2)}%`
      const unsent = set ? [] : [sep, { t: 'not sent' }]
      // Said in the box itself, shut or open, for the reason "not sent" is:
      // a stop the account never reaches is not a detail behind a click.
      const past = name === 'SL' && pastLimit(at) ? [sep, { t: `past ${lossRoom.name}` }] : []
      // In the level's own colour rather than dimmed the way it is inside the
      // open box. There it follows the percentage and is the second reading of
      // one fact; here it is the fact.
      if (!open) {
        return worth
          ? [{ t: worth }, sep, { t: rate, a: 0.72 }, ...past, ...unsent]
          : [{ t: rate }, ...past, ...unsent]
      }
      return [
        { t: name },
        sep,
        { t: rate },
        { t: worth, a: 0.72 },
        ...past,
        ...unsent,
      ]
    }
    if (position.tp > 0 && shows('tp')) {
      pill(yTp, clauses(tpColour, 'TP', tpAt, tpSet, opened('tp')), 'tp', tpColour)
    }
    if (position.sl > 0 && shows('sl')) {
      pill(ySl, clauses(slColour, 'SL', slAt, slSet, opened('sl')), 'sl', slColour)
    }
    // EST on a plan or a resting order, where the figure is this terminal's
    // arithmetic rather than the venue's. The venue says where a position is
    // liquidated once it exists, and that one is drawn without it.
    if (yLiq != null) {
      caption(yLiq, T.liq, `${position.liqEst ? 'EST LIQ' : 'LIQ'}  ${fmt(liq, dp)}`)
    }
    if (showLimit) caption(toY(limitAt), T.liq, `${lossRoom.name.toUpperCase()}  ${fmt(limitAt, dp)}`)
    // Named, because an unlabelled dashed line beside an entry is a mystery
    // rather than an answer. It carries a caption and no box for the same
    // reason liquidation does: there is nothing here to act on. You cannot
    // drag an average, you can only move the order that makes it, and that
    // order already has a box of its own a few pixels away.
    if (blendAt > 0 && shows('entry')) {
      caption(toY(blendAt), entryColour, `AVG  ${fmt(blendAt, dp)}`)
    }
    // The entry in the same box the other two are in, and for the reason they
    // are in one: three levels drawn alike are one plan. An entry set in bare
    // text above its line, while the target and the stop sit in boxes on
    // theirs, reads as a different kind of object rather than as the price the
    // other two are measured from.
    //
    // The entry has no win or lose to show, it is the price the other two are
    // measured from, and nothing is made or lost by reaching it. Its one figure
    // is how much is on: the size of the order in the same currency the target
    // and the stop are counted in, which is the number that decides what those
    // two are worth in the first place.
    //
    // The side stays in the shut box because no colour carries it. Green is the
    // target and red is the stop wherever the trade is pointing, so a chart with
    // a short on it and the word taken out is a chart that has stopped saying
    // which way the trade goes.
    const side = position.side === 'long' ? 'LONG' : 'SHORT'
    // Which resting order it is, because the two wait for price to arrive from
    // opposite directions. Only in the open box: a limit and a stop are the same
    // instruction to a glance, a price with an order at it, and they differ
    // in a way that matters once you are looking at the order rather than at the
    // trade.
    const kind = position.pending
      ? (position.kind === 'stop' ? 'STOP '
        : position.kind === 'market' ? 'MARKET ' : 'LIMIT ')
      : ''
    const onOrder = qtyAt > 0 && entryAt > 0
      ? `${fmt(qtyAt * entryAt, 2)} ${quoteAsset}`
      : ''
    // What the position is making or losing right now, at the right-hand end
    // of the box, open or shut. Only once it has filled: a resting order or a
    // plan has no pnl, and a zero there would read as a trade that is flat.
    // No currency after it: the amount before it already names one.
    const pnl = position.pending
      ? []
      : [sep, { t: `P&L: ${fmtSigned(position.upnl || 0, 2)}` }]
    if (shows('entry')) pill(yEntry, opened('entry') ? [
      { t: `${kind}${side}` },
      ...(position.qty > 0 ? [sep, { t: fmt(position.qty, 4), a: 0.72 }] : []),
      ...(onOrder ? [sep, { t: onOrder, a: 0.72 }] : []),
      // Said once, on the entry, rather than beside every level: it is one
      // sentence about the whole plan, and three copies of it is three times
      // the chart spent on a thing read once.
      ...(position.staged
        ? [sep, { t: 'double-click a line to edit it', a: 0.72 }]
        : []),
      ...pnl,
    ] : [
      { t: side },
      ...(onOrder ? [{ t: onOrder, a: 0.72 }] : []),
      ...pnl,
    ],
    // Recorded so the amount on it can be retyped: a box for a double click
    // to land in. Taking hold of the line itself is zone()'s, and only while
    // nothing has filled at it.
    'entry', entryColour)
    g.restore()

    // The three levels on the axis, in the same filled label the last price
    // gets, and in the colour of the line each one belongs to.
    //
    // A box inside the plot says what the line is and what reaching it is
    // worth; the axis says where it is against every other price on the
    // screen. Only the entry used to get this, so the target and the stop were
    // prices you could read only in their own boxes, next to nothing, in the
    // one column of the chart where the market's own prices are listed. The
    // question a stop is dragged by is "how far below the market", and that is
    // a question about the axis.
    //
    // Drawn at the carried price rather than the resting one. A level being
    // dragged moves its line and its box; a tag that stayed at the price the
    // venue still holds would be the third claim about one level, and the one
    // in the column the eye trusts most.
    //
    // The entry last, so that three levels squeezed into the same few pixels of
    // axis leave the one the other two are measured from on top.
    // A level scrolled off the top or the bottom leaves the axis rather than
    // being pinned to its end. The same rule the last price is drawn under: a
    // tag against the edge is a level at the edge, and this chart does not tell
    // that lie about a price that is off it.
    const levelTag = (y, price, colour) => {
      if (!(price > 0) || y < plot.y || y > plot.y + plot.h) return
      tag(g, plot.x + plot.w, y, priceW, fmt(price, dp), colour)
    }
    if (shows('tp')) levelTag(yTp, tpAt, tpColour)
    if (shows('sl')) levelTag(ySl, slAt, slColour)
    if (shows('entry')) levelTag(yEntry, entryAt, entryColour)
  }
}

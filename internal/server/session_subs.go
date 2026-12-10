package server

import (
	"context"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/feed"
)

// coalesceEvery is how often a tab is sent the state it cares about.
//
// The trade stream prints several thousand times a minute and every one of them
// changes the forming candle. Forwarding each is pointless: the screen refreshes
// at 60 Hz and a human reads maybe two. So updates are folded into a pending
// set and flushed on a timer, which keeps the cost per tab fixed no matter how
// busy the market is, and with several charts open, that matters more, not
// less.
const coalesceEvery = 66 * time.Millisecond

// maxPanes caps how many symbols one tab can hold open.
//
// Each is a venue websocket and a REST depth snapshot. A layout picker offers
// four; the cap is there so a malformed message cannot ask for four hundred.
const maxPanes = 8

// sub is one pane's interest: a symbol at a timeframe.
type sub struct {
	Symbol string `json:"symbol"`
	TF     string `json:"tf"`
	// Venue is optional on the wire. A tab that does not name one gets the
	// default exchange, which keeps every older client working and matches
	// what an unauthenticated visitor sees.
	Venue string `json:"venue,omitempty"`
}

func (s sub) venue() domain.Venue {
	if s.Venue == "" {
		return venues.Default
	}
	return domain.Venue(strings.ToLower(s.Venue))
}

// key identifies one pane's interest. The venue is part of it because the
// same symbol on two exchanges is two different markets: keyed by symbol and
// timeframe alone, switching exchange would leave the old feed held and draw
// the new venue's name over the old venue's prices.
func (s sub) key() string {
	return string(s.venue()) + "|" + strings.ToUpper(s.Symbol) + "|" + s.TF
}

// held is one active subscription: the feed, the interval wanted from it, and
// the way to let it go.
type held struct {
	venue    domain.Venue
	symbol   domain.Symbol
	interval domain.Interval
	release  func()

	// stop ends the feed subscription. Nil while a range pane's history is
	// still being built, because it is not subscribed to anything yet.
	stop func()

	// unhold gives back the range aggregator this pane asked the feed to
	// build, and is nil on a timed interval. A feed folds 1m through 1d for
	// everybody; a range span is a number one user typed, so it exists only
	// while a pane is looking at it.
	unhold func()

	// cancel stops a range pane's history from being built, and the pump that
	// follows it. Nil on a timed interval.
	cancel context.CancelFunc
}

// drop lets go of everything this subscription holds. Caller holds s.mu.
//
// A range pane dropped while its history is in flight has no stop and no
// unhold yet: cancelling is all there is to do here, and the goroutine
// building it gives the aggregator back itself when it finds the pane gone.
func (h *held) drop() {
	if h.cancel != nil {
		h.cancel()
	}
	if h.stop != nil {
		h.stop()
	}
	if h.unhold != nil {
		h.unhold()
	}
	h.release()
}

// setSubs makes the held subscriptions match what the tab asked for.
//
// A diff rather than a teardown and rebuild: switching one pane's symbol should
// not interrupt the other three, and re-subscribing a feed you already hold
// would drop its aggregators mid-candle.
//
// A range pane's history is built off to the side, see holdRange. It is a
// round trip to the venue that can wait most of a minute on the request
// budget, and built here it held the session lock for all of it, which is the
// lock the write loop stages every update under: every pane on the tab froze
// while one of them loaded, and the tab reported its own socket quiet. It also
// held the read loop, so a second pane change queued behind the first, and a
// pane moved from ETH to ZEC paid for ETH's whole history before ZEC's began.
func (s *session) setSubs(ctx context.Context, want []sub) {
	if len(want) > maxPanes {
		want = want[:maxPanes]
	}

	wanted := make(map[string]sub, len(want))
	for _, w := range want {
		if w.Symbol == "" {
			continue
		}
		if _, err := domain.ParseInterval(w.TF); err != nil {
			continue
		}
		wanted[w.key()] = w
	}

	// The snapshots for the panes opened here, queued once the lock is let go.
	//
	// Queued under it, they deadlocked the session. The queue is drained by the
	// write loop, and the write loop stages each update under this same lock,
	// so a pane changing market while the queue was full held the lock waiting
	// for room that only the lock's holder could make. Nothing on that session
	// ran again: not the writes, not the check that lets a closed tab go, and
	// its account events were dropped every five seconds for as long as the
	// daemon stayed up. A tab left hidden is what fills the queue.
	var snaps []feed.Update
	defer func() { s.queueSnaps(ctx, snaps) }()

	s.mu.Lock()
	defer s.mu.Unlock()

	for k, h := range s.held {
		if _, keep := wanted[k]; !keep {
			h.drop()
			delete(s.held, k)
		}
	}

	for k, w := range wanted {
		if _, have := s.held[k]; have {
			continue
		}
		iv, _ := domain.ParseInterval(w.TF)
		symbol := domain.Symbol(strings.ToUpper(w.Symbol))
		venue := w.venue()

		f, release, err := s.srv.reg.Acquire(feed.Key{Venue: venue, Symbol: symbol})
		if err != nil {
			// An unknown venue, or a symbol that exchange does not list. Both
			// are normal when a watchlist spans three venues, so the pane is
			// told rather than the socket being torn down.
			s.send(ctx, envelope{T: "error", Venue: venue, Symbol: symbol, Error: err.Error()})
			continue
		}

		h := &held{venue: venue, symbol: symbol, interval: iv, release: release}
		s.held[k] = h

		// A range interval has to be built before it can be subscribed to: no
		// feed folds one until a pane asks for that exact span.
		if iv.Kind() == domain.Ranged {
			hctx, cancel := context.WithCancel(ctx)
			h.cancel = cancel
			go s.holdRange(hctx, k, h, f)
			continue
		}
		snaps = append(snaps, s.attach(ctx, h, f))
	}
}

// holdRange builds a range pane's history and then subscribes it, without
// the session lock and off the read loop. See setSubs.
//
// The pane can be dropped while this runs, by the tab moving it on or closing.
// Dropping cancels ctx, which stops the fetches, and whatever was built by
// then is given back here, because drop had nothing to give back yet.
func (s *session) holdRange(ctx context.Context, k string, h *held, f *feed.Feed) {
	unhold, err := f.HoldRange(ctx, h.interval)

	s.mu.Lock()
	if s.held[k] != h {
		s.mu.Unlock()
		if unhold != nil {
			unhold()
		}
		return
	}
	if err != nil {
		// A venue that will not say what the instrument ticks in cannot size
		// the bar, and that is told to the pane rather than drawn as an empty
		// chart. Not held, so the next subs from the tab tries again.
		delete(s.held, k)
		h.release()
		s.mu.Unlock()
		s.send(ctx, envelope{T: "error", Venue: h.venue, Symbol: h.symbol, Error: err.Error()})
		return
	}
	h.unhold = unhold
	snap := s.attach(ctx, h, f)
	s.mu.Unlock()

	s.queueSnaps(ctx, []feed.Update{snap})
}

// attach subscribes a held pane to its feed, starts its pump, and returns the
// snapshot it opens on. Caller holds s.mu.
func (s *session) attach(ctx context.Context, h *held, f *feed.Feed) feed.Update {
	iv := h.interval
	ch, stop := f.Subscribe(512)
	h.stop = stop

	// One pump per subscription, forwarding into the session's single
	// channel so the coalescing loop stays the only writer to the socket.
	go s.pump(ctx, ch, iv)

	// Draw immediately rather than waiting for the next print.
	//
	// This one waits for room rather than being dropped, for the reason
	// funding waits above and then some. A snapshot is the whole of a range
	// chart's history: no venue publishes range candles, so the bars in it
	// exist nowhere but in the aggregator that folded them and /api/candles
	// has nothing to answer with. Dropped, the pane does not lose a frame,
	// it loses its chart, and then fills one bar at a time from the socket,
	// which on a forty-dollar span of BTCUSDT is two candles in ten minutes.
	//
	// And it is dropped exactly when it matters. Three panes resubscribing
	// after a reconnect subscribe into a socket already streaming books and
	// quotes for the panes ahead of them, which is the case the funding
	// comment above describes: the buffer is full of frames that will be
	// superseded a tick later, and the one frame that cannot be sent again
	// is the one thrown away.
	//
	// Queued by the caller once the lock is let go, see queueSnaps.
	return f.Snapshot(iv)
}

// pump forwards one subscription's updates into the session's queue until the
// subscription closes.
func (s *session) pump(ctx context.Context, ch <-chan feed.Update, iv domain.Interval) {
	for u := range ch {
		if u.Kind == "candle" && u.Interval != iv {
			continue
		}
		select {
		case s.updates <- u:
		case <-ctx.Done():
			return
		default:
			// The tab is behind. Prices, books and bars recover by
			// themselves, the next one along is the truth and it is
			// milliseconds away.
			//
			// Funding does not. It is published when a feed starts and
			// then every couple of minutes, so a frame dropped here is
			// a chart with no funding on it until the next poll, which
			// is exactly what happened to the second, third and fourth
			// panes: they subscribe into a socket already streaming, the
			// buffer is full of book updates for the pane before them,
			// and the one frame that mattered was the one thrown away.
			// So this one waits for room.
			//
			// A closed candle does not either. The feed never sends it
			// again: the next candle is the one after, and the chart fills
			// the bars between flat at the last close, a run of doji with
			// VWAP level across it where the market moved. One a bar, so
			// waiting for it costs nothing the frames around it would not.
			if u.Kind == "funding" || (u.Kind == "candle" && u.Final) {
				select {
				case s.updates <- u:
				case <-ctx.Done():
					return
				}
			}
		}
	}
}

// queueSnaps hands opening snapshots to the write loop, waiting for room.
// Never under s.mu, see the deadlock described in setSubs.
func (s *session) queueSnaps(ctx context.Context, snaps []feed.Update) {
	for _, snap := range snaps {
		select {
		case s.updates <- snap:
		case <-ctx.Done():
			return
		}
	}
}

func (s *session) releaseAll() {
	s.mu.Lock()
	for k, h := range s.held {
		h.drop()
		delete(s.held, k)
	}
	rel := s.watchRel
	s.watch, s.watchRel = nil, nil
	marksRel := s.marksRel
	s.marks, s.marksRel = nil, nil
	tapeRel := s.tapeRel
	s.tapeSym, s.tapeRel = "", nil
	s.mu.Unlock()

	// Outside the lock: releasing reconciles the board, and that walks a socket.
	if rel != nil {
		rel()
	}
	if marksRel != nil {
		marksRel()
	}
	// At once rather than after the linger: the linger is for a tab moving
	// between markets, and this tab is not coming back.
	if tapeRel != nil {
		tapeRel()
	}
}
func (s *session) stage(u feed.Update) {
	s.mu.Lock()
	defer s.mu.Unlock()

	// A closed bar is a fact the chart appends, so it must not be overwritten
	// by the forming bar that follows it a millisecond later.
	if u.Kind == "candle" && u.Final {
		s.final = append(s.final, u)
		return
	}
	if u.Kind == "book" {
		u.Bids = groupLevels(u.Bids, s.depthStep, false, depthBands)
		u.Asks = groupLevels(u.Asks, s.depthStep, true, depthBands)
	}

	s.pending[u.Kind+"|"+string(u.Symbol)+"|"+string(u.Interval)] = u
}
func (s *session) flush(ctx context.Context) bool {
	s.mu.Lock()
	final := s.final
	s.final = nil
	out := make([]feed.Update, 0, len(s.pending))
	for k, u := range s.pending {
		out = append(out, u)
		delete(s.pending, k)
	}
	s.mu.Unlock()

	for _, u := range final {
		if !s.send(ctx, updateEnvelope(u)) {
			return false
		}
	}
	for _, u := range out {
		if !s.send(ctx, updateEnvelope(u)) {
			return false
		}
	}
	return true
}

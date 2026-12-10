// Trades into bars, and the repair that keeps them honest.
//
// A candle folded from the socket alone is missing whatever the socket missed:
// a reconnect drops trades, and the bar that was forming across it understates
// its own volume for as long as it lives. The reseed below is what fixes that,
// by asking the venue for the bars it has already closed and replacing ours
// with them.
//
// The other half is the roll. A bar closes because the clock passed its
// boundary, and which clock that is matters, see clock.go.

package feed

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// reseedEvery is how often each aggregator is refreshed from REST.
//
// A locally folded bar drifts: a reconnect loses trades that are never
// redelivered, so volume silently under-reports. Re-seeding replaces the
// accumulation with the exchange's own numbers often enough that the drift
// never has time to matter.
const reseedEvery = 30 * time.Second

// reseedPeriod is reseedEvery, or what the venue says it can afford.
func reseedPeriod(m exchange.Market) time.Duration {
	if p, ok := m.(exchange.ReseedPacer); ok {
		if d := p.ReseedEvery(); d > 0 {
			return d
		}
	}
	return reseedEvery
}

// noteState asks for a reseed when a socket opens again after dropping.
//
// What the reseed repairs is what the drop lost, and waiting for the next tick
// leaves the bars short until then, which on a paced venue is minutes. The
// first open asks for nothing: housekeeping reseeds on the way in.
func (f *Feed) noteState(st wsconn.State) {
	switch st {
	case wsconn.StateClosed:
		f.dropped.Store(true)
	case wsconn.StateOpen:
		f.markOpen(time.Now().UnixMilli())
		if f.dropped.Swap(false) {
			select {
			case f.reseedSoon <- struct{}{}:
			default:
			}
		}
	}
}

// markOpen notes that a socket of this feed has just opened.
func (f *Feed) markOpen(atMS int64) { f.openedMS.Store(atMS) }

// replayGraceMS is how far before the open a print may be stamped and still be
// taken as live. It covers the two clocks disagreeing before any frame has said
// by how much: the machine this was written on ran 2.8 seconds ahead.
const replayGraceMS = 5_000

// replayed is whether a print was stamped before the socket that carried it
// opened, which makes it history the venue sent on subscribe, not a trade.
//
// Hyperliquid answers a trades subscription with its last thirty prints, and on
// a quiet market those reach back minutes. Folded as live, the oldest of them
// opened a bar for a candle the feed never saw start, holding only its last few
// prints, and that bar went out as final over the whole one the chart had from
// REST. They are also no measure of the clock: a print ten minutes old says
// nothing about how far apart the clocks are.
func (f *Feed) replayed(atMS int64) bool {
	opened := f.openedMS.Load()
	if opened == 0 || atMS <= 0 {
		return false
	}
	f.mu.RLock()
	if f.haveSkew {
		opened -= f.skewMS
	}
	f.mu.RUnlock()
	return atMS < opened-replayGraceMS
}

// foldTrade adds one trade to every interval and collects what to publish.
//
// Publishing happens after the lock is dropped: publish walks subscriber
// channels, and holding the aggregator lock across that would let a slow
// subscriber delay the fold for every other interval.
func (f *Feed) foldTrade(tr *domain.Trade) {
	var out []Update

	f.mu.Lock()
	f.recent = append(f.recent, *tr)
	if over := len(f.recent) - maxHeldPrints; over > 0 {
		f.recent = append(f.recent[:0], f.recent[over:]...)
	}
	if old := tr.AtMS - recentKeep.Milliseconds(); len(f.recent) > 0 && f.recent[0].AtMS < old {
		cut := 0
		for cut < len(f.recent) && f.recent[cut].AtMS < old {
			cut++
		}
		f.recent = append(f.recent[:0], f.recent[cut:]...)
	}
	for iv, a := range f.aggs {
		// With the aggressor's side where the folder keeps it, which is the
		// timed bars. A range bar's history is spread across candles by
		// estimate, so it never claims a taker volume and takes no side.
		if s, ok := a.(sidedFolder); ok {
			s.AddSided(tr.Price, tr.Qty, tr.AtMS, !tr.BuyerMaker)
		} else {
			a.Add(tr.Price, tr.Qty, tr.AtMS)
		}
		for _, b := range a.DrainRolled() {
			bar := b
			out = append(out, Update{Kind: "candle", Interval: iv, Bar: &bar, Final: true})
		}
		if b := a.Forming(); b != nil {
			cp := *b
			out = append(out, Update{Kind: "candle", Interval: iv, Bar: &cp})
		}
	}
	f.mu.Unlock()

	for _, u := range out {
		f.publish(u)
	}
}

// How long the feed keeps its live prints, and how many at most.
//
// Long enough to reach back past a range history being built, which can wait
// on the venue budget for tens of seconds. The count is for a burst. Past
// either, the oldest go, and a history that no longer meets them keeps its gap
// flag. See HoldRange.
const (
	recentKeep    = 3 * time.Minute
	maxHeldPrints = 200_000
)

// sidedFolder is a folder that counts taker volume. See candles.Bar.TakerBuy.
type sidedFolder interface {
	AddSided(price, qty float64, atMS int64, takerBuy bool)
}

func (f *Feed) housekeeping(ctx context.Context) {
	// A venue streaming its own candles has its bars repaired on every trade,
	// and is refreshed from REST only when a socket comes back. See timedReseed.
	timed := timedReseed(f.cfg.Market)
	if timed {
		f.reseedAll(ctx)
	}
	f.resyncBook(ctx)

	var seedC <-chan time.Time
	if timed {
		seed := time.NewTicker(reseedPeriod(f.cfg.Market))
		defer seed.Stop()
		seedC = seed.C
	}
	roll := time.NewTicker(250 * time.Millisecond)
	defer roll.Stop()

	// Whether this feed's sockets are in the middle of an outage nothing else
	// reports, and when it started. Locals rather than fields: this loop is the
	// only thing that looks at them. See silence.go.
	silent := false
	silentFrom := time.Now()

	for {
		select {
		case <-ctx.Done():
			return

		case <-seedC:
			f.reseedAll(ctx)

		case <-f.reseedSoon:
			f.reseedAll(ctx)

		case <-roll.C:
			// Close bars the clock has passed, so a market that stops trading
			// does not leave the last candle looking current forever.
			//
			// The venue's clock, not this machine's, see noteClock for what
			// the difference between them did to every candle on the chart.
			now := f.venueNow()
			var out []Update
			f.mu.Lock()
			for iv, a := range f.aggs {
				a.RollTo(now)
				for _, b := range a.DrainRolled() {
					bar := b
					out = append(out, Update{Kind: "candle", Interval: iv, Bar: &bar, Final: true})
				}
			}
			f.mu.Unlock()
			for _, u := range out {
				f.publish(u)
			}

			if f.bk.NeedsSnapshot() {
				f.resyncBook(ctx)
			}
			st := f.status()
			var ev silenceEvent
			silent, ev = silenceStep(silent, st)
			switch ev {
			case silenceBegan:
				silentFrom = time.Now()
				f.log.Warn("the venue socket is open and has stopped delivering",
					"quiet", time.Duration(st.AgeMS)*time.Millisecond)
			case silenceEnded:
				f.log.Info("the venue socket is delivering again",
					"after", time.Since(silentFrom).Round(time.Second))
			}
			f.publish(Update{Kind: "status", Status: st})
		}
	}
}

// reseedAll replaces each forming bar with the exchange's own numbers, and
// repairs the bar behind it.
func (f *Feed) reseedAll(ctx context.Context) {
	// Nobody is waiting on this, so on a venue with a shared request budget it
	// goes after the charts that somebody is. See exchange.Background.
	ctx = exchange.Background(ctx)
	var out []Update

	for _, iv := range f.cfg.Intervals {
		bars, err := exchange.Klines(ctx, f.cfg.Market, f.cfg.Symbol, iv, 2, 0, 0)
		if err != nil || len(bars) == 0 {
			continue
		}
		f.mu.Lock()
		if a, ok := f.aggs[iv]; ok {
			a.Seed(bars[len(bars)-1])
			// Say so. Seeding corrects the candle on screen, and until this was
			// here the correction sat in the aggregator until the next trade
			// pushed it out, which is fine on BTCUSDT at three hundred trades
			// a second, and is exactly wrong in the case seeding exists for. A
			// socket that has dropped delivers no trades, so the one moment the
			// repair matters is the one moment nothing was carrying it.
			if b := a.Forming(); b != nil {
				bar := *b
				out = append(out, Update{Kind: "candle", Interval: iv, Bar: &bar})
			}
		}
		// The closed bar behind the forming one, as the venue has it.
		//
		// Seeding repairs the candle still forming. This repairs the one that
		// already closed, which nothing else ever revisits: a bar folded here
		// can be missing whatever traded while the socket was down, and once it
		// has been published as final it is the chart's last word on that
		// candle until the whole series is refetched.
		//
		// Republished only when it has changed. Otherwise a weekly candle would
		// be sent again every thirty seconds for a week.
		if len(bars) > 1 {
			prev := bars[len(bars)-2]
			if was, seen := f.repaired[iv]; !seen || was != prev {
				f.repaired[iv] = prev
				bar := prev
				out = append(out, Update{Kind: "candle", Interval: iv, Bar: &bar, Final: true})
			}
		}
		f.mu.Unlock()
	}

	for _, u := range out {
		f.publish(u)
	}
	// The series has been repaired from REST, so whatever the sockets missed
	// no longer matters.
	for _, c := range f.connections() {
		c.ClearGap()
	}
}

// timedReseed is whether a feed refreshes its bars from REST on a timer and
// when it opens. Not on a venue whose socket streams its own candles: those
// frames are the same repair, free, on every trade. A reconnect still asks,
// because what the drop lost is in no frame. See noteState.
func timedReseed(m exchange.Market) bool {
	s, ok := m.(exchange.CandleStreamer)
	return !ok || !s.StreamsCandles()
}

// foldCandle takes one of the venue's own candle frames.
//
// The forming bar takes the venue's figures, the way a REST seed would. A
// frame for a later candle than the one forming is left for the trades to
// open: replacing the forming bar from it would drop the closing bar the
// aggregator is about to publish. And a frame for a later candle than the
// last one seen means that last one is finished, so its final figures go out
// as the closed bar, which is what the REST repair of the bar behind did.
func (f *Feed) foldCandle(c domain.Candle) {
	bar := candles.Bar{
		OpenMS: c.OpenMS, Open: c.Open, High: c.High, Low: c.Low, Close: c.Close,
		Volume: c.Volume, QuoteVolume: c.QuoteVolume, Trades: c.Trades,
	}
	var out []Update

	f.mu.Lock()
	if prev, seen := f.streamed[c.Interval]; seen && prev.OpenMS < c.OpenMS {
		if was, ok := f.repaired[c.Interval]; !ok || was != prev {
			f.repaired[c.Interval] = prev
			closed := prev
			out = append(out, Update{Kind: "candle", Interval: c.Interval, Bar: &closed, Final: true})
		}
	}
	if prev, seen := f.streamed[c.Interval]; !seen || prev.OpenMS <= c.OpenMS {
		f.streamed[c.Interval] = bar
	}
	if a, ok := f.aggs[c.Interval]; ok {
		if cur := a.Forming(); cur == nil || cur.OpenMS == c.OpenMS {
			a.Seed(bar)
			if b := a.Forming(); b != nil {
				formed := *b
				out = append(out, Update{Kind: "candle", Interval: c.Interval, Bar: &formed})
			}
		}
	}
	f.mu.Unlock()

	for _, u := range out {
		f.publish(u)
	}
}

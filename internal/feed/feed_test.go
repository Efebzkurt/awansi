package feed

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/book"
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// What one frame does to a feed.
//
// feed.go is 1260 lines and had no test file. Its Decode step is per-venue and
// well covered in the adapter packages; what was not covered is everything this
// file does *after* decoding, the funding merge, the fold, the clock offset,
// the fan-out, which is venue-independent and is where a wrong number reaches
// every open tab at once.
//
// Characterization tests, written before the file is split up in Phase 2.

// scriptedMarket is an exchange.Market that decodes whatever the test wrote.
//
// Decode is the only method these tests reach; the rest satisfy the interface
// and say so if something calls them unexpectedly.
type scriptedMarket struct {
	venue   domain.Venue
	decode  func(raw []byte, nowMS int64) (domain.Event, error)
	klines  []candles.Bar
	kliErr  error
	seenIVs []domain.Interval
	// Only the book tests need one; nil is the sequencer a market that is never
	// asked about its book hands back.
	seq book.Sequencer
}

func (m *scriptedMarket) Venue() domain.Venue { return m.venue }
func (m *scriptedMarket) Caps() exchange.Caps { return exchange.Caps{} }

func (m *scriptedMarket) Klines(_ context.Context, _ domain.Symbol, iv domain.Interval, _ int, _, _ int64) ([]candles.Bar, error) {
	m.seenIVs = append(m.seenIVs, iv)
	return m.klines, m.kliErr
}

func (m *scriptedMarket) DepthSnapshot(context.Context, domain.Symbol, int) (book.Snapshot, error) {
	return book.Snapshot{}, nil
}
func (m *scriptedMarket) Instruments(context.Context) ([]domain.Instrument, error) {
	return nil, nil
}
func (m *scriptedMarket) Tickers(context.Context) ([]domain.Ticker, error) { return nil, nil }
func (m *scriptedMarket) ServerTimeMS(context.Context) (int64, error)      { return 0, nil }
func (m *scriptedMarket) Streams(context.Context, domain.Symbol) ([]exchange.StreamSpec, error) {
	return nil, nil
}

func (m *scriptedMarket) Decode(raw []byte, nowMS int64) (domain.Event, error) {
	return m.decode(raw, nowMS)
}

func (m *scriptedMarket) Sequencer() book.Sequencer { return m.seq }
func (m *scriptedMarket) BoardStreams() (exchange.StreamSpec, error) {
	return exchange.StreamSpec{}, nil
}
func (m *scriptedMarket) BoardSubscribe([]domain.Symbol, bool, int64) ([]byte, error) {
	return nil, nil
}

// events feeds a fixed sequence: the nth frame decodes to the nth event.
func events(venue domain.Venue, evs ...domain.Event) *scriptedMarket {
	i := 0
	return &scriptedMarket{
		venue: venue,
		decode: func([]byte, int64) (domain.Event, error) {
			e := evs[i%len(evs)]
			i++
			return e, nil
		},
	}
}

func quiet() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func feedOn(m exchange.Market) *Feed {
	return New(Config{
		Market:    m,
		Symbol:    "BTCUSDT",
		Intervals: []domain.Interval{domain.I1m},
		Log:       quiet(),
	})
}

// drain collects what a feed published while fn ran.
func drain(t *testing.T, f *Feed, fn func()) []Update {
	t.Helper()
	ch, stop := f.Subscribe(64)
	defer stop()

	done := make(chan []Update, 1)
	go func() {
		var got []Update
		timer := time.NewTimer(150 * time.Millisecond)
		defer timer.Stop()
		for {
			select {
			case u, ok := <-ch:
				if !ok {
					done <- got
					return
				}
				got = append(got, u)
			case <-timer.C:
				done <- got
				return
			}
		}
	}()

	fn()
	return <-done
}

func funding(f domain.Funding) domain.Event {
	return domain.Event{Kind: domain.EventFunding, Funding: &f}
}

// --- the funding merge -------------------------------------------------------
//
// The rate can arrive on a delta channel: the whole record on the
// subscription's opening snapshot and then, on later frames, whichever fields
// moved, so a missing field means unchanged, never gone. Overwriting the
// record from a partial frame makes the countdown disappear, and these are the
// tests that catch it.

func TestFundingKeepsFieldsALaterFrameDoesNotCarry(t *testing.T) {
	m := events(domain.Hyperliquid,
		funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0001, NextMS: 1700000000000, IntervalH: 8, Mark: 50000, AtMS: 1}),
		funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0002, AtMS: 2}),
	)
	f := feedOn(m)

	f.onMessage([]byte("{}"), 1)
	f.onMessage([]byte("{}"), 2)

	f.mu.RLock()
	got := f.funding
	f.mu.RUnlock()

	if got.Rate != 0.0002 {
		t.Errorf("rate = %v, want the newer 0.0002", got.Rate)
	}
	if got.NextMS != 1700000000000 {
		t.Errorf("next = %d, want it kept from the opening snapshot, this is the countdown disappearing", got.NextMS)
	}
	if got.IntervalH != 8 {
		t.Errorf("interval = %v, want it kept", got.IntervalH)
	}
	if got.Mark != 50000 {
		t.Errorf("mark = %v, want it kept", got.Mark)
	}
}

// The market's context rides on the same frames and is kept the same way: a
// frame without open interest has not said it went to zero.
func TestFundingKeepsTheMarketContext(t *testing.T) {
	m := events(domain.Hyperliquid,
		funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0001, Mark: 50000, AtMS: 1,
			OpenInterest: 1200, Oracle: 50010, DayVolume: 3e9, PrevDay: 49000}),
		funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0002, AtMS: 2, OpenInterest: 1250}),
	)
	f := feedOn(m)
	f.onMessage([]byte("{}"), 1)
	f.onMessage([]byte("{}"), 2)

	f.mu.RLock()
	got := f.funding
	f.mu.RUnlock()
	if got.OpenInterest != 1250 {
		t.Errorf("open interest %v, want the newer 1250", got.OpenInterest)
	}
	if got.Oracle != 50010 || got.DayVolume != 3e9 || got.PrevDay != 49000 {
		t.Errorf("oracle %v, volume %v, prev day %v: want them kept", got.Oracle, got.DayVolume, got.PrevDay)
	}
}

// A new mark is sent on its own, because a position's PnL is priced at it, but
// no more than once a second however often the venue repeats it.
func TestFundingSendsANewMarkAtMostOnceASecond(t *testing.T) {
	at := func(mark float64, ms int64) domain.Event {
		return funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0001, NextMS: 1700000000000, Mark: mark, AtMS: ms})
	}
	m := events(domain.Hyperliquid, at(50000, 1000), at(50001, 1400), at(50002, 2000), at(50002, 3500))
	f := feedOn(m)

	got := drain(t, f, func() {
		f.onMessage([]byte("{}"), 1000)
		f.onMessage([]byte("{}"), 1400)
		f.onMessage([]byte("{}"), 2000)
		f.onMessage([]byte("{}"), 3500)
	})

	var marks []float64
	for _, u := range got {
		if u.Kind == "funding" {
			marks = append(marks, u.Funding.Mark)
		}
	}
	// The first frame, then the one a second later carrying the latest mark.
	// The one in between is folded into it, and the last is a repeat.
	if len(marks) != 2 || marks[0] != 50000 || marks[1] != 50002 {
		t.Errorf("published marks %v, want [50000 50002]", marks)
	}
}

// A repeat is not worth a frame: this can ride along on every ticker update,
// several times a second, and the browser already has it.
func TestFundingIsPublishedOnlyWhenTheRateOrTheTimeMoves(t *testing.T) {
	same := domain.Funding{Symbol: "BTCUSDT", Rate: 0.0001, NextMS: 1700000000000, AtMS: 1}
	m := events(domain.Hyperliquid, funding(same), funding(same), funding(same))
	f := feedOn(m)

	got := drain(t, f, func() {
		f.onMessage([]byte("{}"), 1)
		f.onMessage([]byte("{}"), 2)
		f.onMessage([]byte("{}"), 3)
	})

	n := 0
	for _, u := range got {
		if u.Kind == "funding" {
			n++
		}
	}
	if n != 1 {
		t.Errorf("published %d funding updates for three identical frames, want 1", n)
	}
}

func TestANewNextTimeIsWorthAFrameEvenAtTheSameRate(t *testing.T) {
	m := events(domain.Hyperliquid,
		funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0001, NextMS: 1000, AtMS: 1}),
		funding(domain.Funding{Symbol: "BTCUSDT", Rate: 0.0001, NextMS: 2000, AtMS: 2}),
	)
	f := feedOn(m)

	got := drain(t, f, func() {
		f.onMessage([]byte("{}"), 1)
		f.onMessage([]byte("{}"), 2)
	})

	n := 0
	for _, u := range got {
		if u.Kind == "funding" {
			n++
		}
	}
	if n != 2 {
		t.Errorf("published %d funding updates, want 2, the countdown moved", n)
	}
}

// The rate is read off whatever frame carried it, not only off a frame that was
// nothing else. A venue can send it on the same object as the touch, and a
// switch on the kind alone would throw away the one frame certain to have it.
func TestFundingIsTakenOffAFrameThatIsAlsoAQuote(t *testing.T) {
	m := events(domain.Hyperliquid, domain.Event{
		Kind:    domain.EventQuote,
		Quote:   &domain.Quote{Symbol: "BTCUSDT", Bid: 49999, Ask: 50001, AtMS: 1},
		Funding: &domain.Funding{Symbol: "BTCUSDT", Rate: 0.0003, NextMS: 1000, AtMS: 1},
	})
	f := feedOn(m)

	got := drain(t, f, func() { f.onMessage([]byte("{}"), 1) })

	var sawFunding, sawQuote bool
	for _, u := range got {
		switch u.Kind {
		case "funding":
			sawFunding = true
		case "quote":
			sawQuote = true
		}
	}
	if !sawFunding {
		t.Error("the rate on a quote frame was thrown away")
	}
	if !sawQuote {
		t.Error("the quote on that frame was lost too")
	}
}

// --- the clock ---------------------------------------------------------------
//
// The gap between when a frame arrived and when the venue stamped it is this
// machine's clock error plus its time on the wire. Wire time is never negative,
// so the smallest gap seen is the closest thing to the error on its own.

func TestTheClockOffsetIsTheSmallestGapSeenRatherThanTheLatest(t *testing.T) {
	f := feedOn(events(domain.Hyperliquid))

	f.noteClock(1000, 900)  // 100ms: a slow frame
	f.noteClock(1100, 1080) // 20ms: closer to the truth
	f.noteClock(1200, 1000) // 200ms: slower still, and must not drag it back

	f.mu.RLock()
	got := f.skewMS
	f.mu.RUnlock()
	if got != 20 {
		t.Errorf("skew = %dms, want 20, a running minimum, not an average", got)
	}
}

func TestAFrameWithNoTimestampDoesNotMoveTheClock(t *testing.T) {
	f := feedOn(events(domain.Hyperliquid))
	f.noteClock(1000, 900)
	f.noteClock(1100, 0)
	f.noteClock(0, 1000)

	f.mu.RLock()
	got := f.skewMS
	f.mu.RUnlock()
	if got != 100 {
		t.Errorf("skew = %dms, want the 100 it had", got)
	}
}

// Rolling candles on a clock 2.8 seconds ahead of the venue closed every bar
// early: the trades from the end of it then arrived for a boundary already
// reported closed, and every boundary showed a gap the venue's data does not
// have.
func TestVenueNowRunsBehindTheLocalClockByTheMeasuredOffset(t *testing.T) {
	f := feedOn(events(domain.Hyperliquid))

	before := f.venueNow()
	if d := time.Now().UnixMilli() - before; d > 50 {
		t.Errorf("with no frame seen yet venueNow is %dms behind local, want the local clock", d)
	}

	now := time.Now().UnixMilli()
	f.noteClock(now, now-2800)
	if d := time.Now().UnixMilli() - f.venueNow(); d < 2700 || d > 2900 {
		t.Errorf("venueNow is %dms behind local, want about 2800", d)
	}
}

// --- the fold ----------------------------------------------------------------

func TestEveryPrintInAFrameIsFolded(t *testing.T) {
	// A trades frame batches several prints, and a decoder that kept one row in
	// three would close every tick bar three times too late with nothing able
	// to notice.
	now := time.Now().UnixMilli()
	m := events(domain.Hyperliquid, domain.Event{
		Kind: domain.EventTrade,
		Trades: []domain.Trade{
			{Symbol: "BTCUSDT", Price: 50000, Qty: 1, AtMS: now},
			{Symbol: "BTCUSDT", Price: 50010, Qty: 2, AtMS: now + 1},
			{Symbol: "BTCUSDT", Price: 50020, Qty: 3, AtMS: now + 2},
		},
	})
	f := feedOn(m)

	f.onMessage([]byte("{}"), now)

	bar := f.Snapshot(domain.I1m).Bar
	if bar == nil {
		t.Fatal("the frame folded into no bar at all")
	}
	if bar.Volume != 6 {
		t.Errorf("volume = %v, want 6, every print in the frame, not just the last", bar.Volume)
	}
	if bar.Trades != 3 {
		t.Errorf("trades = %d, want 3, the print count is a tick bar's boundary", bar.Trades)
	}
	if bar.Close != 50020 {
		t.Errorf("close = %v, want the last print 50020", bar.Close)
	}
	if bar.High != 50020 || bar.Low != 50000 {
		t.Errorf("range = %v..%v, want 50000..50020", bar.Low, bar.High)
	}
}

func TestAQuoteIsPublishedAndRemembered(t *testing.T) {
	m := events(domain.Hyperliquid, domain.Event{
		Kind:  domain.EventQuote,
		Quote: &domain.Quote{Symbol: "BTCUSDT", Bid: 49999, Ask: 50001, AtMS: 1},
	})
	f := feedOn(m)

	got := drain(t, f, func() { f.onMessage([]byte("{}"), 1) })

	var found *domain.Quote
	for _, u := range got {
		if u.Kind == "quote" {
			found = u.Quote
		}
	}
	if found == nil {
		t.Fatal("no quote was published")
	}
	if found.Bid != 49999 || found.Ask != 50001 {
		t.Errorf("quote = %+v, want the one decoded", found)
	}
}

// A frame the adapter cannot read is dropped rather than fatal: venues send
// control frames, heartbeats and subscription acknowledgements down the same
// socket as the data.
func TestAFrameTheAdapterCannotDecodeIsIgnored(t *testing.T) {
	m := &scriptedMarket{
		venue: domain.Hyperliquid,
		decode: func([]byte, int64) (domain.Event, error) {
			return domain.Event{}, io.ErrUnexpectedEOF
		},
	}
	f := feedOn(m)

	got := drain(t, f, func() { f.onMessage([]byte(`{"op":"pong"}`), 1) })
	if len(got) != 0 {
		t.Errorf("an undecodable frame published %d updates, want none", len(got))
	}
}

// Every subscriber gets every update: one feed per market fans out to every tab
// showing it.
func TestEverySubscriberSeesTheSameUpdate(t *testing.T) {
	m := events(domain.Hyperliquid, domain.Event{
		Kind:  domain.EventQuote,
		Quote: &domain.Quote{Symbol: "BTCUSDT", Bid: 1, Ask: 2, AtMS: 1},
	})
	f := feedOn(m)

	a, stopA := f.Subscribe(64)
	defer stopA()
	b, stopB := f.Subscribe(64)
	defer stopB()

	go f.onMessage([]byte("{}"), 1)

	for i, ch := range []<-chan Update{a, b} {
		select {
		case u := <-ch:
			if u.Kind != "quote" {
				t.Errorf("subscriber %d got %q, want a quote", i, u.Kind)
			}
		case <-time.After(time.Second):
			t.Errorf("subscriber %d got nothing", i)
		}
	}
}

// A guard against the envelope types drifting apart: what a feed publishes is
// what a browser is sent, and both halves are read by the same person.
func TestAnUpdateSurvivesBeingEncoded(t *testing.T) {
	q := domain.Quote{Symbol: "BTCUSDT", Bid: 1, Ask: 2, AtMS: 3}
	if _, err := json.Marshal(Update{Kind: "quote", Quote: &q}); err != nil {
		t.Fatalf("an update does not encode: %v", err)
	}
}

// --- the book is held back until it is one -----------------------------------
//
// A delta that arrives before its snapshot is buffered rather than applied, so
// the book behind it is empty. Publishing it anyway put an empty ladder on
// screen between every pair of full ones, for as long as the venue took to
// sync, which on a symbol that has just been opened is seconds of a panel
// flickering between having depth and having none.

// openSeq accepts everything once a snapshot has been seen, and buffers until
// then: the simplest shape the interface allows.
type openSeq struct{ synced bool }

func (s *openSeq) Reset(int64) { s.synced = true }
func (s *openSeq) Decide(domain.BookDelta) book.Decision {
	if !s.synced {
		return book.Buffer
	}
	return book.Apply
}
func (s *openSeq) Synced() bool { return s.synced }

func bookUpdates(us []Update) []Update {
	var out []Update
	for _, u := range us {
		if u.Kind == "book" {
			out = append(out, u)
		}
	}
	return out
}

func TestABookIsNotPublishedBeforeItHasASnapshot(t *testing.T) {
	m := events(domain.Hyperliquid, domain.Event{
		Kind: domain.EventBookDelta,
		Book: &domain.BookDelta{
			Symbol: "BTCUSDT",
			Bids:   []domain.Level{{Price: 100, Size: 1}},
			Asks:   []domain.Level{{Price: 101, Size: 1}},
			AtMS:   1,
		},
	})
	m.seq = &openSeq{}
	f := feedOn(m)

	got := drain(t, f, func() { f.onMessage([]byte("{}"), 1) })

	if n := len(bookUpdates(got)); n != 0 {
		t.Fatalf("published %d book updates before the snapshot, want none", n)
	}
}

func TestABookIsPublishedOnceItIsReady(t *testing.T) {
	m := events(domain.Hyperliquid, domain.Event{
		Kind: domain.EventBookDelta,
		Book: &domain.BookDelta{
			Symbol:   "BTCUSDT",
			Snapshot: true,
			Bids:     []domain.Level{{Price: 100, Size: 2}},
			Asks:     []domain.Level{{Price: 101, Size: 3}},
			AtMS:     1,
		},
	})
	m.seq = &openSeq{}
	f := feedOn(m)

	got := bookUpdates(drain(t, f, func() { f.onMessage([]byte("{}"), 1) }))

	if len(got) != 1 {
		t.Fatalf("published %d book updates, want one", len(got))
	}
	if len(got[0].Bids) != 1 || got[0].Bids[0].Price != 100 {
		t.Errorf("bids = %+v, want the snapshot's", got[0].Bids)
	}
	if len(got[0].Asks) != 1 || got[0].Asks[0].Price != 101 {
		t.Errorf("asks = %+v, want the snapshot's", got[0].Asks)
	}
}

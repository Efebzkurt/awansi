package server

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/book"
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/feed"
)

// socketlessMarket is a venue with no sockets: a feed opened on it stops at
// once, and everything a pane asks of it before then answers empty.
type socketlessMarket struct{}

func (socketlessMarket) Venue() domain.Venue { return domain.Hyperliquid }
func (socketlessMarket) Caps() exchange.Caps { return exchange.Caps{} }
func (socketlessMarket) Klines(context.Context, domain.Symbol, domain.Interval, int, int64, int64) ([]candles.Bar, error) {
	return nil, nil
}
func (socketlessMarket) DepthSnapshot(context.Context, domain.Symbol, int) (book.Snapshot, error) {
	return book.Snapshot{}, nil
}
func (socketlessMarket) Instruments(context.Context) ([]domain.Instrument, error) { return nil, nil }
func (socketlessMarket) Tickers(context.Context) ([]domain.Ticker, error)         { return nil, nil }
func (socketlessMarket) ServerTimeMS(context.Context) (int64, error)              { return 0, nil }
func (socketlessMarket) Streams(context.Context, domain.Symbol) ([]exchange.StreamSpec, error) {
	return nil, errors.New("no sockets in this test")
}
func (socketlessMarket) Decode([]byte, int64) (domain.Event, error) { return domain.Event{}, nil }
func (socketlessMarket) Sequencer() book.Sequencer                  { return &book.SnapshotSequencer{} }
func (socketlessMarket) BoardStreams() (exchange.StreamSpec, error) {
	return exchange.StreamSpec{}, nil
}
func (socketlessMarket) BoardSubscribe([]domain.Symbol, bool, int64) ([]byte, error) {
	return nil, nil
}

// A pane changing market while the session's queue is full must leave the
// session's lock free while its snapshot waits for room.
//
// The write loop is what makes room, and it stages every update under that
// lock. Held while waiting, the session never ran again: found live, a hidden
// tab's session dropping account events every five seconds for over an hour.
func TestSetSubsWaitsForRoomWithoutHoldingTheLock(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	reg := feed.NewRegistry(ctx, map[domain.Venue]exchange.Market{domain.Hyperliquid: socketlessMarket{}}, quiet)

	s := &session{
		srv:     &Server{reg: reg},
		log:     quiet,
		held:    make(map[string]*held),
		updates: make(chan feed.Update, 1),
	}
	s.updates <- feed.Update{Kind: "quote"} // the tab is behind

	done := make(chan struct{})
	go func() {
		s.setSubs(ctx, []sub{{Symbol: "BTCUSDT", TF: "1m", Venue: "hyperliquid"}})
		close(done)
	}()

	// The pane is held and the lock is free, while the snapshot still waits.
	deadline := time.Now().Add(2 * time.Second)
	for {
		if s.mu.TryLock() {
			n := len(s.held)
			s.mu.Unlock()
			if n == 1 {
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatal("setSubs kept the session lock while its snapshot waited for room")
		}
		time.Sleep(5 * time.Millisecond)
	}
	select {
	case <-done:
		t.Fatal("setSubs returned with the queue full; the snapshot was dropped")
	default:
	}

	// Room, as the write loop would make it, and the snapshot goes in.
	<-s.updates
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("setSubs never queued the snapshot once there was room")
	}
	if u := <-s.updates; u.Kind != "snapshot" {
		t.Errorf("queued %q, want the pane's snapshot", u.Kind)
	}
}

// stalledRangeMarket ticks in cents and holds a range pane's probe until the
// caller gives up, which is a range pane's history waiting on a drained venue
// budget. gaveUp is closed when it gives up.
type stalledRangeMarket struct {
	socketlessMarket
	gaveUp chan struct{}
	once   sync.Once
}

func (m *stalledRangeMarket) Instruments(context.Context) ([]domain.Instrument, error) {
	return []domain.Instrument{{Symbol: "ZECUSDT", TickSize: 0.01}, {Symbol: "ETHUSDT", TickSize: 0.01}}, nil
}

func (m *stalledRangeMarket) Klines(ctx context.Context, _ domain.Symbol, _ domain.Interval, limit int, _, _ int64) ([]candles.Bar, error) {
	// Only the range probe, sixty minutes of candles, is held: a feed asks for
	// candles of its own, and one of those giving up is not the pane's.
	if limit != 60 {
		return nil, nil
	}
	<-ctx.Done()
	m.once.Do(func() { close(m.gaveUp) })
	return nil, ctx.Err()
}

// A range pane whose history is slow must not hold up the tab, and must stop
// being fetched once the tab moves the pane on.
//
// Built inside setSubs, it held the session lock and the read loop for as long
// as the venue took: every pane on the tab froze while one loaded, and a pane
// moved from ETH to ZEC paid for all of ETH's history before ZEC's began.
// Found live, a ZECUSDT range chart taking about a minute to open.
func TestASlowRangeHistoryHoldsNothingUpAndStopsWhenThePaneMoves(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	m := &stalledRangeMarket{gaveUp: make(chan struct{})}
	reg := feed.NewRegistry(ctx, map[domain.Venue]exchange.Market{domain.Hyperliquid: m}, quiet)

	s := &session{
		srv:     &Server{reg: reg},
		log:     quiet,
		held:    make(map[string]*held),
		updates: make(chan feed.Update, 16),
	}

	returned := make(chan struct{})
	go func() {
		s.setSubs(ctx, []sub{{Symbol: "ETHUSDT", TF: "100r", Venue: "hyperliquid"}})
		close(returned)
	}()
	select {
	case <-returned:
	case <-time.After(2 * time.Second):
		t.Fatal("setSubs waited on a range pane's history, holding up the read loop")
	}
	if !s.mu.TryLock() {
		t.Fatal("the session lock is held while a range pane's history loads")
	}
	s.mu.Unlock()

	// The pane moves on before its history arrives.
	s.setSubs(ctx, []sub{{Symbol: "ZECUSDT", TF: "1m", Venue: "hyperliquid"}})
	select {
	case <-m.gaveUp:
	case <-time.After(2 * time.Second):
		t.Fatal("the history of a pane that moved on is still being fetched")
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.held) != 1 {
		t.Fatalf("holding %d subscriptions, want the one pane still open", len(s.held))
	}
	for k := range s.held {
		if k != "hyperliquid|ZECUSDT|1m" {
			t.Fatalf("holding %q, want the ZECUSDT pane", k)
		}
	}
}

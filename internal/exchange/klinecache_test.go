package exchange

import (
	"container/list"
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
)

// countingMarket answers Klines and counts how often it was actually asked.
// The interface is embedded rather than implemented: everything else here would
// be a stub nobody calls, and a nil embed makes that explicit by panicking.
type countingMarket struct {
	Market
	calls atomic.Int64
	delay time.Duration
}

func (m *countingMarket) Venue() domain.Venue { return domain.Hyperliquid }

func (m *countingMarket) Klines(ctx context.Context, sym domain.Symbol, iv domain.Interval,
	limit int, startMS, endMS int64) ([]candles.Bar, error) {
	m.calls.Add(1)
	time.Sleep(m.delay)
	return []candles.Bar{{OpenMS: 1, Close: 77000}}, nil
}

func freshCache() *klineCache {
	return &klineCache{
		live: cacheLive, closed: cacheClosed, max: cacheMax,
		entries: map[string]*list.Element{},
		order:   list.New(),
		pending: map[string]*inflight{},
	}
}

func TestTheSecondAskerGetsTheFirstOnesAnswer(t *testing.T) {
	c := freshCache()
	m := &countingMarket{}

	for i := 0; i < 5; i++ {
		bars, err := c.klines(context.Background(), m, "BTCUSDT", domain.I5m, 500, 0, 0)
		if err != nil {
			t.Fatal(err)
		}
		if len(bars) != 1 {
			t.Fatalf("got %d bars", len(bars))
		}
	}
	if got := m.calls.Load(); got != 1 {
		t.Errorf("the venue was asked %d times for the same page, want 1", got)
	}

	// A different page is a different question.
	if _, err := c.klines(context.Background(), m, "BTCUSDT", domain.I1h, 500, 0, 0); err != nil {
		t.Fatal(err)
	}
	if got := m.calls.Load(); got != 2 {
		t.Errorf("the venue was asked %d times for two pages, want 2", got)
	}
}

func TestPanesOpeningTogetherCostOneRequest(t *testing.T) {
	c := freshCache()
	// Slow enough that every goroutine is inside the call before it returns,
	// which is the case the in-flight map exists for, a plain cache would
	// let all ten through and ban the box on a busy morning.
	m := &countingMarket{delay: 60 * time.Millisecond}

	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := c.klines(context.Background(), m, "BTCUSDT", domain.I5m, 500, 0, 0); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()

	if got := m.calls.Load(); got != 1 {
		t.Errorf("ten panes opening together cost %d requests, want 1", got)
	}
}

func TestClosedPagesAreHeldLongerThanLiveOnes(t *testing.T) {
	c := freshCache()
	now := time.Now().UnixMilli()

	// A page that runs to now ends in the bar currently forming.
	if got := c.ttl(domain.I5m, 0); got != c.live {
		t.Errorf("a page with no end is held for %v, want the live %v", got, c.live)
	}
	if got := c.ttl(domain.I5m, now); got != c.live {
		t.Errorf("a page ending now is held for %v, want the live %v", got, c.live)
	}
	// A page that ended a day ago is closed candles and cannot change.
	if got := c.ttl(domain.I5m, now-86_400_000); got != c.closed {
		t.Errorf("a page of yesterday's candles is held for %v, want the closed %v", got, c.closed)
	}
}

func TestTheCacheDoesNotGrowWithoutLimit(t *testing.T) {
	c := freshCache()
	c.max = 4
	m := &countingMarket{}

	for i := 0; i < 20; i++ {
		if _, err := c.klines(context.Background(), m, domain.Symbol("SYM"), domain.I5m, i, 0, 0); err != nil {
			t.Fatal(err)
		}
	}
	if got := c.order.Len(); got != 4 {
		t.Errorf("the cache holds %d pages, want its limit of 4", got)
	}
	if got := len(c.entries); got != 4 {
		t.Errorf("the index holds %d keys but the list holds 4", got)
	}
}

// cancelAwareMarket holds its first request until the caller gives up, and
// answers every later one at once.
type cancelAwareMarket struct {
	Market
	calls   atomic.Int64
	started chan struct{}
}

func (m *cancelAwareMarket) Venue() domain.Venue { return domain.Hyperliquid }

func (m *cancelAwareMarket) Klines(ctx context.Context, sym domain.Symbol, iv domain.Interval,
	limit int, startMS, endMS int64) ([]candles.Bar, error) {
	if m.calls.Add(1) == 1 {
		close(m.started)
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return []candles.Bar{{OpenMS: 1, Close: 77000}}, nil
}

// A pane waiting on another pane's fetch gets an answer even when that other
// pane gives up. Range panes cancel their history when the tab moves them on,
// and the pane still waiting on the same page did not ask to be cancelled.
func TestAWaiterIsNotCancelledByTheOneItWaitedOn(t *testing.T) {
	c := freshCache()
	m := &cancelAwareMarket{started: make(chan struct{})}

	leaderCtx, cancelLeader := context.WithCancel(context.Background())
	go func() { _, _ = c.klines(leaderCtx, m, "ZECUSDT", domain.I1m, 1500, 0, 0) }()
	<-m.started

	got := make(chan error, 1)
	go func() {
		_, err := c.klines(context.Background(), m, "ZECUSDT", domain.I1m, 1500, 0, 0)
		got <- err
	}()
	// Let the waiter find the fetch in flight before the leader walks away.
	time.Sleep(50 * time.Millisecond)
	cancelLeader()

	select {
	case err := <-got:
		if err != nil {
			t.Fatalf("the waiter inherited the leader's cancel: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the waiter never got an answer")
	}
}

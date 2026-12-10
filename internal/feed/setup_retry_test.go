package feed

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// A market whose streams cannot be named the first few times it is asked.
type flakyStreams struct {
	scriptedMarket
	fails  int32
	asked  atomic.Int32
	dialed chan struct{}
}

func (m *flakyStreams) Streams(context.Context, domain.Symbol) ([]exchange.StreamSpec, error) {
	if m.asked.Add(1) <= m.fails {
		return nil, errors.New("XYZ:GOLDUSDC is not listed on Hyperliquid")
	}
	return []exchange.StreamSpec{{
		Name: "test/gold",
		URL:  "ws://unused",
		Dial: func(ctx context.Context, _ string, _ int64) (wsconn.Link, error) {
			select {
			case m.dialed <- struct{}{}:
			default:
			}
			<-ctx.Done()
			return nil, ctx.Err()
		},
	}}, nil
}

func fastSetupRetry(t *testing.T) {
	first, most := setupRetryFirst, setupRetryMost
	setupRetryFirst, setupRetryMost = time.Millisecond, 4*time.Millisecond
	t.Cleanup(func() { setupRetryFirst, setupRetryMost = first, most })
}

// On 2026-11-29 the gold feed was told once that its market was not listed,
// gave up, and stayed held and dead under the tab that asked for it. A feed
// that could not start keeps trying while it is held.
func TestAFeedThatCouldNotStartTriesAgain(t *testing.T) {
	fastSetupRetry(t)
	m := &flakyStreams{scriptedMarket: scriptedMarket{venue: "hyperliquid", seq: &openSeq{}}, fails: 3, dialed: make(chan struct{}, 1)}
	f := feedOn(m)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- f.Run(ctx) }()

	select {
	case <-m.dialed:
	case err := <-done:
		t.Fatalf("Run gave up after %d asks: %v", m.asked.Load(), err)
	case <-time.After(2 * time.Second):
		t.Fatalf("never connected after %d asks", m.asked.Load())
	}
	if got := m.asked.Load(); got != 4 {
		t.Errorf("asked for streams %d times, want 4", got)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not end when the feed was let go")
	}
}

// Let go while it is still failing, it stops trying.
func TestAFeedLetGoWhileFailingStops(t *testing.T) {
	fastSetupRetry(t)
	m := &flakyStreams{scriptedMarket: scriptedMarket{venue: "hyperliquid", seq: &openSeq{}}, fails: 1 << 30, dialed: make(chan struct{}, 1)}
	f := feedOn(m)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- f.Run(ctx) }()
	time.Sleep(30 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Error("a feed that never started ended without saying why")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Run kept trying after the feed was let go")
	}
	if m.asked.Load() < 2 {
		t.Errorf("asked only %d times", m.asked.Load())
	}
}

package feed

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
)

func quietReg(t *testing.T) (*Registry, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	// Discard logs: these tests start feeds, which try to dial the venue. The
	// dial failing is fine, what is under test is the bookkeeping around it,
	// not the socket.
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	return NewRegistry(ctx, venues.All(), log), cancel
}

func TestRegistrySharesOneFeedPerSymbol(t *testing.T) {
	r, _ := quietReg(t)

	a, relA, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	b, relB, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	defer relA()
	defer relB()

	if a != b {
		t.Fatal("two subscribers to one symbol got two feeds; market data is public and should be shared")
	}
	if got := len(r.Live()); got != 1 {
		t.Errorf("live feeds = %d, want 1", got)
	}
}

func TestRegistryKeepsSymbolsApart(t *testing.T) {
	r, _ := quietReg(t)

	a, relA, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	b, relB, _ := r.Acquire(Key{domain.Hyperliquid, "ETHUSDT"})
	defer relA()
	defer relB()

	if a == b {
		t.Fatal("two symbols shared one feed")
	}
	if got := len(r.Live()); got != 2 {
		t.Errorf("live feeds = %d, want 2", got)
	}
}

func TestSymbolsAreNormalisedToUpper(t *testing.T) {
	r, _ := quietReg(t)

	a, relA, _ := r.Acquire(Key{domain.Hyperliquid, "btcusdt"})
	b, relB, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	defer relA()
	defer relB()

	if a != b {
		t.Fatal("case difference produced a second feed and a second venue socket")
	}
}

// A feed must outlive its last subscriber briefly. Clicking through a symbol
// list otherwise tears down and rebuilds a websocket per keystroke, and each
// rebuild costs a REST snapshot and a set of aggregators that start empty.
func TestAFeedSurvivesItsLastSubscriberForAWhile(t *testing.T) {
	r, _ := quietReg(t)

	_, release, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	release()

	if got := len(r.Live()); got != 1 {
		t.Fatalf("feed closed immediately on release; live = %d, want 1", got)
	}

	// Coming back during the grace period must reuse it rather than restart.
	f2, rel2, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	defer rel2()
	if f2 == nil {
		t.Fatal("re-acquire returned nothing")
	}
	if got := len(r.Live()); got != 1 {
		t.Errorf("live feeds = %d, want 1", got)
	}
}

func TestReleasingTwiceIsHarmless(t *testing.T) {
	r, _ := quietReg(t)

	_, releaseA, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	_, releaseB, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})

	// A double release would drop the refcount below what is actually held and
	// close a feed another pane is still drawing from.
	releaseA()
	releaseA()
	releaseA()

	if got := len(r.Live()); got != 1 {
		t.Fatalf("live feeds = %d, want 1, a repeated release closed a held feed", got)
	}
	releaseB()
}

func TestCancellingTheParentStopsEverything(t *testing.T) {
	r, cancel := quietReg(t)

	_, relA, _ := r.Acquire(Key{domain.Hyperliquid, "BTCUSDT"})
	_, relB, _ := r.Acquire(Key{domain.Hyperliquid, "ETHUSDT"})
	defer relA()
	defer relB()

	cancel()

	// The registry does not empty itself on cancel, the feeds' own contexts
	// are done, which is what stops their sockets. This asserts the shutdown
	// path does not panic or block, which is the failure that would matter.
	time.Sleep(20 * time.Millisecond)
	_ = r.Live()
}

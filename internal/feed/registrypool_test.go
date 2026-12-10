package feed

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// The bookkeeping around a feed, watched rather than inferred.
//
// registry_test.go beside this drives the real thing: it acquires against the
// real venue list, and the feeds it starts try to dial the venue and fail, which
// is fine because what those tests are about is sharing rather than the socket.
// What they cannot do is watch an eviction, the real grace is three quarters
// of a minute, or count how many times a feed was opened.
//
// These use the three seams instead, the ones account.Hub already had for the
// same reason. Both halves of the parallel now have them, and both are held to
// the same properties: internal/pool is one implementation under both.

// seamed is a Registry that opens feeds without dialling anything and evicts on
// a timescale a test can watch.
func seamed(t *testing.T) (*Registry, *int) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	r := NewRegistry(ctx, map[domain.Venue]exchange.Market{
		domain.Hyperliquid: nil,
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))

	r.grace = 20 * time.Millisecond
	r.serve = func(context.Context, Key, *Feed) {}

	opened := 0
	var mu sync.Mutex
	r.build = func(Key) (*Feed, error) {
		mu.Lock()
		opened++
		mu.Unlock()
		return &Feed{}, nil
	}
	// The pool reads the seams when it is built, so replacing one means
	// building it again.
	r.start()
	return r, &opened
}

func btc() Key { return Key{Venue: domain.Hyperliquid, Symbol: "BTCUSDT"} }

func TestAnUnknownExchangeIsRefusedWithoutOpeningAnything(t *testing.T) {
	r, opened := seamed(t)

	if _, _, err := r.Acquire(Key{Venue: "nasdaq", Symbol: "BTCUSDT"}); err == nil {
		t.Error("an exchange this daemon does not have was accepted")
	}
	if *opened != 0 {
		t.Errorf("opened %d feeds for an exchange that does not exist", *opened)
	}
}

// The grace, watched. The test beside this one checks that a feed is still
// there the instant after release, which cannot tell a grace from no grace at
// all: the eviction runs on a timer's goroutine and has not been scheduled yet
// either way.
func TestAFeedIsStillThereInsideTheGrace(t *testing.T) {
	r, opened := seamed(t)

	_, release, _ := r.Acquire(btc())
	release()

	time.Sleep(5 * time.Millisecond) // a quarter of the grace
	if got := len(r.Live()); got != 1 {
		t.Fatalf("closed inside the grace; live = %d, want 1", got)
	}

	_, rel2, _ := r.Acquire(btc())
	defer rel2()
	if *opened != 1 {
		t.Errorf("opened %d feeds, want 1, the grace did not hold it", *opened)
	}
}

// And is closed once nobody has come back. Nothing in the tests beside this
// waits long enough to see this happen at all.
func TestAFeedIsClosedOnceNobodyComesBack(t *testing.T) {
	r, _ := seamed(t)

	_, release, _ := r.Acquire(btc())
	release()

	waitUntil(t, func() bool { return len(r.Live()) == 0 })
}

// The context handed to serve is cancelled when the feed is evicted, which is
// what actually closes the socket. Without it the goroutine reads on.
func TestEvictingAFeedCancelsWhatIsServingIt(t *testing.T) {
	r, _ := seamed(t)

	done := make(chan struct{})
	r.serve = func(ctx context.Context, _ Key, _ *Feed) {
		<-ctx.Done()
		close(done)
	}
	r.start()

	_, release, _ := r.Acquire(btc())
	release()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the feed was evicted and its goroutine was never told")
	}
}

// The eviction re-checks under the lock, because a subscriber may arrive
// between the timer firing and the timer's work running.
func TestASubscriberArrivingAsTheTimerFiresKeepsTheFeed(t *testing.T) {
	r, _ := seamed(t)

	for i := 0; i < 12; i++ {
		_, release, _ := r.Acquire(btc())
		release()
		// Land somewhere around the grace, so some of these race the timer.
		time.Sleep(time.Duration(i%3) * 10 * time.Millisecond)

		f, rel, err := r.Acquire(btc())
		if err != nil {
			t.Fatalf("acquire %d: %v", i, err)
		}
		if f == nil {
			t.Fatalf("acquire %d returned nothing", i)
		}

		// Held across the moment the timer runs. Asking only that Acquire
		// answered would pass with the re-check deleted: it would evict the
		// feed under this subscriber and open another on the next call.
		time.Sleep(40 * time.Millisecond)
		if got := len(r.Live()); got != 1 {
			t.Fatalf("acquire %d: live = %d while still held, want 1", i, got)
		}
		rel()
	}
}

// waitUntil spins until cond holds, or fails the test.
func waitUntil(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("condition never became true")
}

package account

import (
	"context"
	"io"
	"log/slog"
	"sync/atomic"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// countingTrader counts the reads a reconcile pass makes.
type countingTrader struct {
	protectingTrader
	balances atomic.Int32
}

func (c *countingTrader) Warm(context.Context) error { return nil }
func (c *countingTrader) Balance(context.Context) (domain.VenueBalance, error) {
	c.balances.Add(1)
	return domain.VenueBalance{Venue: domain.Hyperliquid}, nil
}
func (c *countingTrader) KeyProblem(context.Context) (string, bool) { return "", false }
func (c *countingTrader) ListsWholeAccount() bool                   { return true }
func (c *countingTrader) AccountOpenOrders(context.Context) ([]domain.Order, error) {
	return nil, nil
}

// An account nobody is looking at is not polled. The background sweep, an
// order request and the idle grace all hold accounts, and a loop that read
// every one of them on a timer read every registered account forever.
func TestAnUnwatchedAccountIsNotPolled(t *testing.T) {
	was := reconcileIdle
	reconcileIdle = 20 * time.Millisecond
	t.Cleanup(func() { reconcileIdle = was })
	tr := &countingTrader{}
	a := newAccount(Key{UserID: uuid.New(), Venue: domain.Hyperliquid}, tr, newRecordingLedger(),
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	a.reads = nil

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go a.reconcileLoop(ctx)

	time.Sleep(200 * time.Millisecond)
	if n := tr.balances.Load(); n != 0 {
		t.Fatalf("an account no tab watches was read %d times", n)
	}

	// A tab arriving starts a pass at once, and the loop keeps going while it
	// stays.
	_, stop := a.Subscribe(8)
	deadline := time.Now().Add(time.Second)
	for tr.balances.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := tr.balances.Load(); n < 2 {
		t.Fatalf("a watched account was read %d times in a second, want it polled", n)
	}

	// And it stops again when the tab goes.
	stop()
	time.Sleep(60 * time.Millisecond)
	after := tr.balances.Load()
	time.Sleep(200 * time.Millisecond)
	if n := tr.balances.Load(); n != after {
		t.Errorf("reads went on after the last tab left: %d then %d", after, n)
	}
}

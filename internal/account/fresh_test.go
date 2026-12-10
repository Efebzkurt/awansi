package account

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// readingTrader answers the two reads Fresh makes, and counts them.
type readingTrader struct {
	protectingTrader
	balanceReads atomic.Int32
	balErr       error
}

func (r *readingTrader) Warm(context.Context) error { return nil }
func (r *readingTrader) Balance(context.Context) (domain.VenueBalance, error) {
	r.balanceReads.Add(1)
	time.Sleep(20 * time.Millisecond) // long enough for callers to pile up
	if r.balErr != nil {
		return domain.VenueBalance{}, r.balErr
	}
	return domain.VenueBalance{Venue: domain.Hyperliquid, Equity: 5.36, Free: 5.36,
		Assets: []domain.Balance{{Asset: "USDC", Free: 5.36, Total: 5.36}}}, nil
}

func reading(t *testing.T) (*Account, *readingTrader) {
	t.Helper()
	tr := &readingTrader{}
	tr.positions = []domain.Position{{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Side: domain.Buy, Qty: 0.17}}
	a := newAccount(Key{UserID: uuid.New(), Venue: domain.Hyperliquid}, tr, newRecordingLedger(),
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	a.reads = nil
	return a, tr
}

// An account no tab keeps current is read for the decision, and many callers
// at once share one read.
func TestFreshReadsAnAccountNobodyIsStreamingOnce(t *testing.T) {
	a, tr := reading(t)

	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			snap, err := a.Fresh(context.Background(), time.Second)
			if err != nil {
				t.Error(err)
				return
			}
			if snap.Balance.Equity != 5.36 || len(snap.Positions) != 1 {
				t.Errorf("snapshot = %+v, want the balance and the position just read", snap)
			}
		}()
	}
	wg.Wait()
	if n := tr.balanceReads.Load(); n != 1 {
		t.Errorf("five callers made %d reads, want 1", n)
	}

	// Something sent since: the next decision reads again.
	a.Touch()
	if _, err := a.Fresh(context.Background(), time.Second); err != nil {
		t.Fatal(err)
	}
	if n := tr.balanceReads.Load(); n != 2 {
		t.Errorf("after an order was sent the account was read %d times in all, want 2", n)
	}
}

// A position the venue no longer lists is closed, not kept: an order checked
// against a position that is gone is checked against a guess.
func TestFreshClosesAPositionTheVenueNoLongerLists(t *testing.T) {
	a, tr := reading(t)
	if _, err := a.Fresh(context.Background(), 0); err != nil {
		t.Fatal(err)
	}
	tr.mu.Lock()
	tr.positions = nil
	tr.mu.Unlock()
	snap, err := a.Fresh(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Positions) != 0 {
		t.Errorf("positions = %+v, want the closed one gone", snap.Positions)
	}
}

// A tab watching the account no longer keeps it current here: the browser
// reads the venue itself and the daemon's snapshot can be minutes old. So a
// watched account is read for a decision the same as one nobody watches.
func TestFreshReadsAWatchedAccountToo(t *testing.T) {
	a, tr := reading(t)
	_, stop := a.Subscribe(4)
	defer stop()
	b := domain.VenueBalance{Venue: domain.Hyperliquid, Equity: 9, Assets: []domain.Balance{{Asset: "USDC"}}}
	a.handle(domain.AccountEvent{Kind: domain.AccountBalance, Balance: &b})

	snap, err := a.Fresh(context.Background(), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if snap.Balance.Equity != 5.36 || tr.balanceReads.Load() != 1 {
		t.Errorf("equity %v after %d reads, want the venue's 5.36 read once", snap.Balance.Equity, tr.balanceReads.Load())
	}
}

// An account that cannot be read is an error, never an empty snapshot that
// would size an order against no equity.
func TestFreshFailsWhenTheAccountCannotBeRead(t *testing.T) {
	a, tr := reading(t)
	tr.balErr = errors.New("the venue did not answer")
	if _, err := a.Fresh(context.Background(), time.Second); err == nil {
		t.Error("an unreadable account came back as a snapshot")
	}
}

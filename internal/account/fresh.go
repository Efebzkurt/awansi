package account

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// freshState is when the account was last read on purpose, for a decision.
type freshState struct {
	mu    sync.Mutex // one read at a time; a caller arriving mid-read waits for it
	at    time.Time
	dirty atomic.Bool // something was sent since, so the last read no longer speaks for now
}

// Fresh is the account as it is now, for a decision that must not be made on a
// guess: sizing an order, closing a position, placing a stop.
//
// Nothing on this side keeps an account current any more. The browser reads
// it from the venue and draws what it hears, see domain.AccountSource, and the
// snapshot here is whatever the last pass or the last decision read, which can
// be minutes old. Sizing against that is an order checked against a guess. So
// the account is read here: its balance and its positions, once per maxAge,
// by one caller at a time, and again after anything is sent. An error means
// the account could not be read, and the caller refuses rather than guesses.
func (a *Account) Fresh(ctx context.Context, maxAge time.Duration) (Snapshot, error) {
	a.fresh.mu.Lock()
	defer a.fresh.mu.Unlock()
	if !a.fresh.at.IsZero() && !a.fresh.dirty.Load() && time.Since(a.fresh.at) < maxAge {
		return a.Snapshot(), nil
	}

	// The markets before the account: until they are loaded a venue may not
	// know which of its exchanges to read positions on.
	if err := a.trader.Warm(ctx); err != nil && ctx.Err() == nil {
		a.log.Warn("loading the venue's markets", "err", err)
	}

	var (
		wg     sync.WaitGroup
		bal    domain.VenueBalance
		pos    []domain.Position
		balErr error
		posErr error
	)
	wg.Add(2)
	go func() { defer wg.Done(); bal, balErr = a.trader.Balance(ctx) }()
	go func() { defer wg.Done(); pos, posErr = a.trader.Positions(ctx) }()
	wg.Wait()
	if balErr != nil {
		return Snapshot{}, balErr
	}
	if posErr != nil {
		return Snapshot{}, posErr
	}

	a.handle(domain.AccountEvent{Kind: domain.AccountBalance, Venue: a.key.Venue, Balance: &bal, AtMS: bal.AtMS})
	a.applyPositions(pos)
	a.fresh.at = time.Now()
	a.fresh.dirty.Store(false)
	return a.Snapshot(), nil
}

// markDirty says the account is about to change, so the next Fresh reads.
func (a *Account) markDirty() { a.fresh.dirty.Store(true) }

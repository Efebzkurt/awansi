package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/backoff"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/store"
)

// reconcileLoop repairs what the stream could not deliver.
//
// A websocket carries only what happens while it is connected. An order that
// filled during a drop leaves no open order behind, so a snapshot cannot find
// it, only the trade history can, which is why fills are repaired separately
// from positions and balances.
//
// It runs only while a tab is subscribed. An account is also held by the
// background sweep, by an order request, by the entry watcher, and in its
// idle grace after all of those, and none of them is looking at the screen.
// Polling those every twenty seconds was every registered account read
// around the clock on one server IP: about six users filled the venue's
// budget whether anyone was online or not. The sweep runs its own pass.
func (a *Account) reconcileLoop(ctx context.Context) {
	if !a.waitWatched(ctx) {
		return
	}
	// The symbol map before the first signed request rather than underneath it.
	// See Trader.Warm: this is a large public download, and letting the balance
	// call pay for it is what made the balance late.
	if err := a.trader.Warm(ctx); err != nil && ctx.Err() == nil {
		a.log.Warn("loading the venue's markets", "err", err)
	}

	// Once immediately: the account may have changed while the daemon was down,
	// and the first thing a user sees should be current.
	ok := a.reconcile(ctx)
	a.kickHistory(ctx)

	retry := backoff.Schedule{Start: reconcileFirst, Max: reconcileIdle, Jitter: 0.25}

	for {
		wait := reconcileIdle
		if !ok {
			wait = retry.Next()
		} else {
			retry.Reset()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		// Nobody looking: wait for somebody rather than reading on a timer, and
		// read the moment they arrive, since what they see first should be now.
		if !a.watched() && !a.waitWatched(ctx) {
			return
		}
		ok = a.reconcile(ctx)
		a.kickHistory(ctx)
	}
}

// waitWatched blocks until a tab is subscribed, and reports false if the
// account ended first.
func (a *Account) waitWatched(ctx context.Context) bool {
	for !a.watched() {
		select {
		case <-ctx.Done():
			return false
		case <-a.wake:
		}
	}
	return true
}

// reconcile reports whether the account could be read at all.
//
// The balance is what answers that: it is the first signed request of the pass
// and the one the header is waiting for. A false is how the loop above knows to
// come back in seconds rather than in half a minute.
func (a *Account) reconcile(ctx context.Context) bool { return a.reconcilePass(ctx, true) }

// reconcilePass is one pass, with or without asking the venue about the key
// itself. The key check is 140 weight on Hyperliquid, so the background
// sweep, which reads accounts nobody is looking at, leaves it out.
func (a *Account) reconcilePass(ctx context.Context, checkKey bool) bool {
	if ctx.Err() != nil {
		return false
	}

	read := false
	if bal, err := a.trader.Balance(ctx); err == nil {
		read = true
		a.handle(domain.AccountEvent{Kind: domain.AccountBalance, Venue: a.key.Venue,
			Balance: &bal, AtMS: bal.AtMS})
		// A signed request that worked is the only proof this key still does,
		// on every venue but one. Hyperliquid's account is public, so its
		// balance reads whether or not the key can still sign, and it is
		// asked about the key itself, now and then. Asked first, so a key it
		// has stopped accepting is not recorded as working on every pass and
		// as failed straight after.
		if note, bad := a.keyProblem(ctx, checkKey); bad {
			a.noteCredential(ctx, store.CredFailed, note)
			a.handle(domain.AccountEvent{
				Kind: domain.AccountState, Venue: a.key.Venue,
				State: &domain.StreamState{Venue: a.key.Venue, Connected: true, Note: note},
				AtMS:  time.Now().UnixMilli(),
			})
		} else {
			a.noteCredential(ctx, store.CredOK, "")
		}
	} else if ctx.Err() == nil {
		// Warn, not Debug. A balance that will not come back is what the
		// header shows as a dash, and a dash with nothing in the log is a
		// report nobody can act on.
		a.log.Warn("reconcile balance", "err", err)
		// A key the venue will not accept is not a failed request, it is a
		// broken connection the user has to fix. Recorded so the exchange list
		// says so instead of showing "connected" over a key that cannot sign.
		if note, bad := credentialFailure(err); bad {
			a.noteCredential(ctx, store.CredFailed, note)
			a.handle(domain.AccountEvent{
				Kind: domain.AccountState, Venue: a.key.Venue,
				State: &domain.StreamState{
					Venue: a.key.Venue, Connected: false, Stale: true,
					Note: "this " + string(a.key.Venue) + " key was refused: " + note,
				},
				AtMS: time.Now().UnixMilli(),
			})
		}
	}

	if positions, err := a.trader.Positions(ctx); err == nil {
		a.applyPositions(positions)
	} else if ctx.Err() == nil {
		a.log.Debug("reconcile positions", "err", err)
	}

	a.reseatOrders(ctx)
	a.repairFills(ctx)

	// Last, because it is the only part that can write a final state onto an
	// order: the fills and positions above are what usually explain one, and
	// asking the venue about an order it has already reported is a round trip
	// for an answer we now hold.
	a.reconcileOrders(ctx)

	// And the net under every way an entry's fill is noticed: an entry that
	// filled and still has no bracket gets one here, whatever missed it.
	a.protectWaiting(ctx)

	return read
}

// keyProblem asks the venue about the key only when this pass is meant to.
func (a *Account) keyProblem(ctx context.Context, check bool) (string, bool) {
	if !check {
		return "", false
	}
	return a.trader.KeyProblem(exchange.Background(ctx))
}

// applyPositions takes the venue's whole list of positions as the truth: each
// one is recorded, and one held here that the list no longer names is closed.
// A position closed while the socket was down produces no event of its own,
// and without this it would stay on the chart forever.
func (a *Account) applyPositions(positions []domain.Position) {
	seen := make(map[domain.Symbol]bool, len(positions))
	for _, p := range positions {
		seen[p.Symbol] = true
		pos := p
		a.handle(domain.AccountEvent{Kind: domain.AccountPosition, Venue: a.key.Venue,
			Position: &pos, AtMS: pos.AtMS})
	}
	a.mu.RLock()
	var gone []domain.Symbol
	for sym := range a.positions {
		if !seen[sym] {
			gone = append(gone, sym)
		}
	}
	a.mu.RUnlock()
	for _, sym := range gone {
		closed := domain.Position{Venue: a.key.Venue, Symbol: sym}
		a.handle(domain.AccountEvent{Kind: domain.AccountPosition, Venue: a.key.Venue,
			Position: &closed, AtMS: time.Now().UnixMilli()})
	}
}

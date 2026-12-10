package account

import (
	"context"
	"time"
)

// Sweep keeps the ledger true while nobody is looking.
//
// Until this existed, an account was only ever reconciled by a tab: the private
// stream started when a browser attached and stopped two minutes after the last
// one went away. Everything that happened in between, a stop firing overnight,
// a limit filling while the laptop was shut, reached the database only when
// somebody next opened the terminal. The screen was right the moment it loaded,
// so the gap was invisible, and it was still a ledger that was wrong for hours
// at a time.
//
// What this does is deliberately small: for each user with a working key, take
// the same hold a tab would, let the ordinary reconciliation run once, and let
// go. Fills are repaired from trade history, positions and balances refresh,
// and orders nobody has heard about get settled, all through exactly the code
// path a tab already exercises, rather than a second implementation of it that
// would drift.
//
// The cost is one pass per account per interval, on one server IP shared by
// everybody, so it reads only accounts with something in flight: an order whose
// outcome the ledger does not know, or an entry that filled and still waits for
// its bracket. An account with nothing in flight has nothing to repair. It used
// to read every account with a working key, and the account it held stayed
// resident and kept polling on its own timer; see reconcileLoop.
func (h *Hub) Sweep(ctx context.Context, every time.Duration) {
	if every <= 0 {
		h.log.Info("background reconciliation is off; accounts are only repaired while a tab is open")
		return
	}
	h.log.Info("background reconciliation on", "every", every)

	t := time.NewTicker(every)
	defer t.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			h.sweepOnce(ctx)
		}
	}
}

func (h *Hub) sweepOnce(ctx context.Context) {
	rows, err := h.store.LiveOrderAccounts(ctx)
	if err != nil {
		h.log.Warn("sweep: listing accounts with orders in flight", "err", err)
		return
	}

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		k := Key{UserID: row.UserID, Venue: row.Venue}

		// A connection a tab is already holding is one that is already being
		// reconciled on its own timer. Sweeping it too would double this
		// account's request weight for nothing.
		if h.held(k) {
			continue
		}

		acct, release, err := h.Acquire(k)
		if err != nil {
			h.log.Debug("sweep: acquiring", "user", k.UserID, "venue", k.Venue, "err", err)
			continue
		}

		// Bounded, and separate from the sweep's own context: one venue being
		// slow must not hold up everybody else's turn.
		rctx, cancel := context.WithTimeout(ctx, 60*time.Second)
		// The markets first: until they are loaded the venue's list of
		// exchanges is only its own, and a pass would not see positions on the
		// builder exchanges. Without the key check, which is for a tab.
		if err := acct.trader.Warm(rctx); err != nil {
			h.log.Debug("sweep: loading markets", "user", k.UserID, "venue", k.Venue, "err", err)
		}
		acct.reconcilePass(rctx, false)
		cancel()
		release()
	}
}

// held reports whether something already holds this connection.
//
// Held rather than present: a connection inside its idle grace is still there
// and nobody has it, which is exactly the one the sweep may take.
func (h *Hub) held(k Key) bool { return h.accounts.Held(k) }

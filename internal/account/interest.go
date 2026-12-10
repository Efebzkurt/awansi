package account

import (
	"context"

	"github.com/efebzkurt/awansi/internal/domain"
)

// symbolsPerPass bounds the listings one reconcile pass will ask for, and
// recentMarkets how far back the ledger is read for markets worth asking about.
const (
	symbolsPerPass = 12
	recentMarkets  = 40
)

// symbolsOfInterest is every market this account has a reason to ask the venue
// about: what it is holding, what the ledger still calls live, and what it has a
// position in.
//
// Capped, because this is one signed request per market per pass on an IP the
// whole box shares. An account with more markets in flight than this gets the
// rest on the next pass; nothing is closed on a market that was not asked about,
// so the only cost of the cap is latency.
func (a *Account) symbolsOfInterest(ctx context.Context) []domain.Symbol {
	set := make(map[domain.Symbol]struct{}, 8)

	a.mu.RLock()
	for _, o := range a.orders {
		if o.Symbol != "" {
			set[o.Symbol] = struct{}{}
		}
	}
	for sym := range a.positions {
		set[sym] = struct{}{}
	}
	a.mu.RUnlock()

	if rows, err := a.store.LiveOrders(ctx, a.key.UserID); err == nil {
		for _, row := range rows {
			if row.Venue == a.key.Venue && row.Symbol != "" {
				set[row.Symbol] = struct{}{}
			}
		}
	}

	// And the markets recently traded on, whatever the ledger says became of
	// those orders.
	//
	// This is what rediscovers an order the ledger is wrong about. A row closed
	// in error is not live, so it would never put its own market back on this
	// list, and the order it names would stay invisible for as long as the
	// account stayed open, which is exactly what happened to a limit sell on
	// BTCUSDT on 2026-09-03. Asking about the market again costs one listing and
	// makes the mistake self-correcting.
	if rows, err := a.store.RecentOrders(ctx, a.key.UserID, a.key.Venue, recentMarkets); err == nil {
		for _, row := range rows {
			if row.Symbol != "" {
				set[row.Symbol] = struct{}{}
			}
		}
	}

	out := make([]domain.Symbol, 0, len(set))
	for sym := range set {
		out = append(out, sym)
		if len(out) >= symbolsPerPass {
			break
		}
	}
	return out
}

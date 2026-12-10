package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// repairFills refetches trade history since the last fill on file.
//
// Bounded by what we already have rather than by a fixed window, so a daemon
// that was down for an hour catches up and one that reconnected in a second
// asks for almost nothing. Duplicates are free: the unique constraint on
// (user, venue, venue_trade_id) makes re-recording a no-op, and handle drops
// anything that was not new before it reaches a tab.
//
// One market at a time: a call for every market at once can be refused before
// anything is sent, and a refusal logged at debug is a repair that never
// repairs anything.
//
// Only the markets where a missed fill could matter. What this repair is for is
// an entry that filled while the stream was down, carrying a bracket nothing
// has placed, and that can only be an order this terminal still holds as live,
// or a market with a position or an order open on it now. It runs on every
// reconcile tick, so asking about every market the account ever touched would
// spend the shared request budget for nothing. The full trade history is the
// archive's job, see history.go.
func (a *Account) repairFills(ctx context.Context) {
	if a.reads == nil {
		return
	}
	since, err := a.store.LastFillMS(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		a.log.Debug("last fill", "err", err)
		return
	}
	if since > 0 {
		// One second of overlap. Venue timestamps and ours are not the same
		// clock, and a fill exactly on the boundary is one this would miss.
		since -= 1000
	}
	// No further back than one call reads. A venue may answer only the days
	// after since and no more, so a gap longer than that was read as the
	// same empty week on every tick, forever, while anything after it went
	// unread. What this repair is for, an entry filled while nobody was
	// listening that is still open, is inside the last week; anything older is
	// the archive's, see history.go.
	if floor := time.Now().Add(-repairReach).UnixMilli(); since < floor {
		since = floor
	}

	for _, sym := range a.repairSymbols(ctx) {
		fills, err := a.reads.MyTrades(ctx, sym, since)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			a.log.Warn("reconcile fills", "symbol", sym, "err", err)
			continue
		}
		for _, f := range fills {
			fill := f
			a.handle(domain.AccountEvent{Kind: domain.AccountFill, Venue: a.key.Venue,
				Fill: &fill, AtMS: fill.AtMS})
		}
	}
}

// repairReach is how far back the fill repair looks, a little inside the seven
// days one trade listing covers.
const repairReach = 6 * 24 * time.Hour

// repairSymbols is every market a missed fill could matter on, once each.
func (a *Account) repairSymbols(ctx context.Context) []domain.Symbol {
	seen := map[domain.Symbol]bool{}
	var out []domain.Symbol
	add := func(s domain.Symbol) {
		if s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	if rows, err := a.store.LiveOrders(ctx, a.key.UserID); err == nil {
		for _, r := range rows {
			if r.Venue == a.key.Venue {
				add(r.Symbol)
			}
		}
	}
	for _, s := range a.liveSymbols() {
		add(s)
	}
	return out
}

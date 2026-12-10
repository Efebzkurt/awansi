package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// reseatOrders makes the resting orders we hold match the ones the venue has.
//
// The same round trip positions have always had, and it was missing here for a
// reason that reads well and is wrong: resting orders are the stream's job, and
// the stream does do that job, for orders that change while it is listening.
// It says nothing about an order that was already on the book when this Account
// was built. Nothing else filled that gap either: reconcileOrders deliberately
// only chases orders in submitting or unknown, because those are the ones with
// no answer yet.
//
// So a daemon restart, an eviction from the hub, or a socket that came back on
// a new connection left every resting order invisible to the terminal while it
// sat live on the exchange, a limit order somebody placed, saw at the exchange,
// and could not see, cancel or protect here. In-memory state that is only ever
// appended to by events has to be reseated from the source sometimes, or it is
// a cache that never expires.
func (a *Account) reseatOrders(ctx context.Context) {
	// Read before the requests go out, and used below to decide what these
	// answers are allowed to speak for. See ordersGone.
	asked := time.Now().UnixMilli()

	// Asked one market at a time, because the question without a market is not
	// the question it looks like.
	//
	// An unnarrowed listing can come back empty, not an error, not a partial
	// list, an empty one, while the same call naming a symbol returns the
	// order. Measured against a live order on 2026-09-03.
	//
	// Everything downstream reads absence from this answer as death, so an
	// empty answer meant every resting order on the account was cancelled here
	// while it sat live on the exchange. That is the whole of the bug: not a
	// wrong cancel, a wrong question.
	//
	// The markets asked about are the ones this account has a reason to ask
	// about, what it is holding, what the ledger still calls live, and what it
	// has a position in. An order on a market nothing here has heard of is not
	// discovered by this pass, and is also never closed by it: `covered` is what
	// keeps absence meaningful only where a question was actually asked.
	symbols := a.symbolsOfInterest(ctx)
	whole := a.trader.ListsWholeAccount()
	if len(symbols) == 0 && !whole {
		return
	}

	seen := make(map[string]bool, len(symbols))
	covered := make(map[domain.Symbol]bool, len(symbols))
	for _, sym := range listingQuestions(whole, symbols) {
		if ctx.Err() != nil {
			return
		}
		// The whole account comes from the stream's pushed list while it is
		// fresh, with no request. See Trader.AccountOpenOrders.
		var open []domain.Order
		var err error
		if sym == "" {
			open, err = a.trader.AccountOpenOrders(ctx)
		} else {
			open, err = a.trader.OpenOrdersFor(ctx, sym)
		}
		if err != nil {
			if ctx.Err() == nil {
				// Warn, not Debug. Everything below depends on this answer, so a
				// read that keeps failing leaves orders on the screen that the
				// exchange has forgotten, silently, and for as long as it lasts.
				a.log.Warn("could not read open orders; resting orders on this market "+
					"are not being reconciled", "venue", a.key.Venue, "symbol", sym, "err", err)
			}
			continue
		}
		if sym == "" {
			for s := range coveredBy(symbols, open) {
				covered[s] = true
			}
		} else {
			covered[sym] = true
		}

		for _, o := range open {
			ord := o
			key := orderKey(ord)
			if key == "" {
				continue
			}
			seen[key] = true
			a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: a.key.Venue,
				Order: &ord, AtMS: time.Now().UnixMilli()})
		}
	}

	a.settleLedgerAgainst(ctx, seen, covered, asked)

	a.mu.RLock()
	suspects := ordersGone(a.orders, seen, covered, asked)
	a.mu.RUnlock()

	// Absence is what makes an order a suspect, and the venue's own answer about
	// that order is what closes it. See confirmGone.
	for i := range suspects {
		if i >= confirmLimit {
			break
		}
		gone, sure := a.confirmGone(ctx, suspects[i])
		if !sure {
			continue
		}
		gone.AtMS = time.Now().UnixMilli()
		a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: a.key.Venue,
			Order: &gone, AtMS: gone.AtMS})
	}
}

// listingQuestions is what reseatOrders asks the venue. Where one unnarrowed
// listing is the whole account, that is the one question, the empty symbol:
// it finds an order on a market nothing here has mentioned, placed in the
// venue's own app or lost by the ledger, and costs one request rather than
// one per market. Elsewhere it is each market of interest, for the reason the
// comment above gives.
func listingQuestions(wholeAccount bool, interest []domain.Symbol) []domain.Symbol {
	if wholeAccount {
		return []domain.Symbol{""}
	}
	return interest
}

// coveredBy is every market an account-wide listing speaks for: each market
// this account had a reason to ask about, where silence now means no order,
// and each market the answer itself named.
func coveredBy(interest []domain.Symbol, answer []domain.Order) map[domain.Symbol]bool {
	out := make(map[domain.Symbol]bool, len(interest)+len(answer))
	for _, s := range interest {
		out[s] = true
	}
	for _, o := range answer {
		if o.Symbol != "" {
			out[o.Symbol] = true
		}
	}
	return out
}
